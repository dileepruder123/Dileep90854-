import glob
import json
import os
import random
import torch
from tqdm import tqdm
from model.config import GPTConfig
from model.transformer import GPTLanguageModel


def main():
    torch.manual_seed(1337)
    random.seed(1337)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print("Training device:", device)

    paths = sorted(glob.glob("data/raw/*.txt"))
    if not paths:
        raise FileNotFoundError("Add one or more .txt files to data/raw/.")
    docs = []
    for path in paths:
        with open(path, "r", encoding="utf-8") as f:
            value = f.read().strip()
        if value:
            docs.append(value)
    text = "\n\n".join(docs)
    if not text:
        raise ValueError("Your text files are empty.")

    chars = sorted(set(text))
    vocab = chars + ["<unk>"]
    stoi = {ch: i for i, ch in enumerate(vocab)}
    itos = {i: ch for i, ch in enumerate(vocab)}
    encoded = [stoi.get(ch, stoi["<unk>"]) for ch in text]

    os.makedirs("checkpoints", exist_ok=True)
    with open("checkpoints/vocab.json", "w", encoding="utf-8") as f:
        json.dump(vocab, f, ensure_ascii=False, indent=2)

    data = torch.tensor(encoded, dtype=torch.long)
    config = GPTConfig()
    config.vocab_size = len(vocab)
    if len(data) <= config.context_length + 1:
        raise ValueError("Dataset too short. Add more text to data/raw/.")

    split = int(0.9 * len(data))
    train_data, val_data = data[:split], data[split:]
    if len(val_data) <= config.context_length:
        raise ValueError("Validation section too short. Add more text.")

    def get_batch(source):
        max_start = len(source) - config.context_length - 1
        starts = torch.randint(0, max_start + 1, (config.batch_size,))
        x = torch.stack([source[i:i + config.context_length] for i in starts])
        y = torch.stack([source[i + 1:i + config.context_length + 1] for i in starts])
        return x.to(device), y.to(device)

    model = GPTLanguageModel(config).to(device)
    print("Vocabulary size:", config.vocab_size)
    print("Training characters:", len(train_data))
    print("Parameters:", sum(p.numel() for p in model.parameters()))
    optimizer = torch.optim.AdamW(model.parameters(), lr=config.learning_rate, weight_decay=0.01)

    @torch.no_grad()
    def estimate_loss():
        model.eval()
        results = {}
        for name, source in (("train", train_data), ("val", val_data)):
            values = []
            for _ in range(config.eval_batches):
                xb, yb = get_batch(source)
                _, loss = model(xb, yb)
                values.append(loss.item())
            results[name] = sum(values) / len(values)
        model.train()
        return results

    best_val = float("inf")
    for step in tqdm(range(config.max_iters), desc="Training"):
        if step % config.eval_interval == 0 or step == config.max_iters - 1:
            losses = estimate_loss()
            print(f"step {step}: train loss {losses['train']:.4f}, val loss {losses['val']:.4f}")
            if losses["val"] < best_val:
                best_val = losses["val"]
                torch.save({
                    "model_state": model.state_dict(),
                    "vocab": vocab,
                    "config": {
                        "vocab_size": config.vocab_size,
                        "context_length": config.context_length,
                        "embedding_dim": config.embedding_dim,
                        "num_heads": config.num_heads,
                        "num_layers": config.num_layers,
                        "ffn_dim": config.ffn_dim,
                        "dropout": config.dropout,
                    },
                    "step": step,
                    "val_loss": best_val,
                }, "checkpoints/best_model.pt")

        xb, yb = get_batch(train_data)
        _, loss = model(xb, yb)
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()

    print(f"Training complete. Best validation loss: {best_val:.4f}")
    print("Saved: checkpoints/best_model.pt")


if __name__ == "__main__":
    main()
