import torch
from model.config import GPTConfig
from model.transformer import GPTLanguageModel


def main():
    try:
        checkpoint = torch.load("checkpoints/best_model.pt", map_location="cpu", weights_only=True)
    except TypeError:
        checkpoint = torch.load("checkpoints/best_model.pt", map_location="cpu")

    vocab = checkpoint["vocab"]
    stoi = {ch: i for i, ch in enumerate(vocab)}
    itos = {i: ch for i, ch in enumerate(vocab)}
    unknown_id = stoi.get("<unk>", 0)

    def encode(text):
        return [stoi.get(ch, unknown_id) for ch in text]

    def decode(ids):
        return "".join(itos[int(i)] for i in ids if itos[int(i)] != "<unk>")

    config = GPTConfig()
    for key, value in checkpoint["config"].items():
        setattr(config, key, value)

    model = GPTLanguageModel(config)
    model.load_state_dict(checkpoint["model_state"])
    model.eval()

    @torch.no_grad()
    def generate(prompt, max_new_tokens=200, temperature=0.8):
        ids = torch.tensor([encode(prompt)], dtype=torch.long)
        if ids.size(1) == 0:
            ids = torch.zeros((1, 1), dtype=torch.long)
        for _ in range(max_new_tokens):
            context = ids[:, -config.context_length:]
            logits, _ = model(context)
            logits = logits[:, -1, :] / max(temperature, 1e-5)
            probs = torch.softmax(logits, dim=-1)
            next_id = torch.multinomial(probs, num_samples=1)
            ids = torch.cat((ids, next_id), dim=1)
        return decode(ids[0].tolist())

    print("DILEEP-GPT ready. Type 'exit' to quit.")
    while True:
        prompt = input("\nYou: ")
        if prompt.strip().lower() == "exit":
            break
        print("\nDILEEP-GPT:", generate(prompt))


if __name__ == "__main__":
    main()
