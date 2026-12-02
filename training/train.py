import argparse
import glob
import json
import math
import os
import random

import torch
from tqdm import tqdm

from model.config import GPTConfig
from model.transformer import GPTLanguageModel


def parse_args():
    parser = argparse.ArgumentParser(description="Train DILEEP-GPT on the text files in data/.")
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Folder with .txt files to train on. Defaults to data/processed/ if it contains "
             "any .txt files (run `python -m training.prepare_data` first), else data/raw/.",
    )
    parser.add_argument("--out", default="checkpoints/best_model.pt", help="Checkpoint path.")
    parser.add_argument("--max-iters", type=int, default=None, help="Override config.max_iters.")
    parser.add_argument("--batch-size", type=int, default=None, help="Override config.batch_size.")
    parser.add_argument("--eval-interval", type=int, default=None, help="Override config.eval_interval.")
    parser.add_argument(
        "--threads",
        type=int,
        default=max(1, os.cpu_count() or 1),
        help="CPU threads for torch. Defaults to all logical CPUs, which is ~40%% faster than "
             "torch's one-thread-per-physical-core default on hyper-threaded machines.",
    )
    parser.add_argument("--seed", type=int, default=1337)
    return parser.parse_args()


def resolve_data_dir(override):
    if override:
        return override
    if glob.glob(os.path.join("data", "processed", "*.txt")):
        return os.path.join("data", "processed")
    return os.path.join("data", "raw")


def load_text(data_dir):
    paths = sorted(glob.glob(os.path.join(data_dir, "*.txt")))
    if not paths:
        raise FileNotFoundError(f"Add one or more .txt files to {data_dir}/.")
    docs = []
    for path in paths:
        with open(path, "r", encoding="utf-8") as f:
            value = f.read().strip()
        if value:
            docs.append(value)
    if not docs:
        raise ValueError("Your text files are empty.")
    return paths, "\n\n".join(docs)


def get_lr(step, config):
    """Linear warmup for `warmup_iters`, then cosine decay down to min_lr_ratio * learning_rate."""
    if step < config.warmup_iters:
        return config.learning_rate * (step + 1) / config.warmup_iters
    if step >= config.max_iters:
        return config.learning_rate * config.min_lr_ratio
    progress = (step - config.warmup_iters) / max(1, config.max_iters - config.warmup_iters)
    progress = min(1.0, progress)
    decay = 0.5 * (1.0 + math.cos(math.pi * progress))
    return config.learning_rate * (config.min_lr_ratio + (1.0 - config.min_lr_ratio) * decay)


def main():
    args = parse_args()
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    random.seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"

    data_dir = resolve_data_dir(args.data_dir)
    paths, text = load_text(data_dir)
    print("Training device:", device, f"({torch.get_num_threads()} threads)")
    print("Data folder:", data_dir)
    for path in paths:
        print(f"  - {path} ({os.path.getsize(path):,} bytes)")

    chars = sorted(set(text))
    vocab = chars + ["<unk>"]
    stoi = {ch: i for i, ch in enumerate(vocab)}
    encoded = [stoi.get(ch, stoi["<unk>"]) for ch in text]

    config = GPTConfig()
    config.vocab_size = len(vocab)
    for name in ("max_iters", "batch_size", "eval_interval"):
        value = getattr(args, name)
        if value is not None:
            setattr(config, name, value)

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open("checkpoints/vocab.json", "w", encoding="utf-8") as f:
        json.dump(vocab, f, ensure_ascii=False, indent=2)

    data = torch.tensor(encoded, dtype=torch.long)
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
    print("Validation characters:", len(val_data))
    print("Parameters:", sum(p.numel() for p in model.parameters()))
    print(f"Iterations: {config.max_iters}  batch size: {config.batch_size}  "
          f"context length: {config.context_length}")
    print(f"Peak learning rate: {config.learning_rate}  warmup: {config.warmup_iters} steps")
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
    history = []
    for step in tqdm(range(config.max_iters), desc="Training", disable=None):
        lr = get_lr(step, config)
        for group in optimizer.param_groups:
            group["lr"] = lr

        if step % config.eval_interval == 0 or step == config.max_iters - 1:
            losses = estimate_loss()
            history.append({"step": step, "train": losses["train"], "val": losses["val"], "lr": lr})
            print(f"step {step:5d}: train loss {losses['train']:.4f}, val loss {losses['val']:.4f}, lr {lr:.2e}")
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
                    "history": history,
                    "source_files": paths,
                }, args.out)

        xb, yb = get_batch(train_data)
        _, loss = model(xb, yb)
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()

    tokens_seen = config.max_iters * config.batch_size * config.context_length
    print(f"Training complete. Best validation loss: {best_val:.4f}")
    print(f"Tokens seen: {tokens_seen:,} (~{tokens_seen / max(1, len(train_data)):.1f} passes over the training text)")
    print(f"Saved: {args.out}")


if __name__ == "__main__":
    main()
