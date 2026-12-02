import argparse
import torch
from model.config import GPTConfig
from model.transformer import GPTLanguageModel


def parse_args():
    parser = argparse.ArgumentParser(description="Generate text with a trained DILEEP-GPT checkpoint.")
    parser.add_argument("--checkpoint", default="checkpoints/best_model.pt")
    parser.add_argument(
        "--prompt",
        action="append",
        help="Generate once for this prompt and exit (repeat --prompt for several samples). "
             "Without --prompt an interactive chat starts.",
    )
    parser.add_argument("--max-new-tokens", type=int, default=300)
    parser.add_argument("--temperature", type=float, default=0.8)
    parser.add_argument("--top-k", type=int, default=0, help="0 = sample from the full distribution.")
    parser.add_argument("--seed", type=int, default=1337)
    parser.add_argument("--out", default=None, help="Also write the samples to this file.")
    return parser.parse_args()


def load_model(checkpoint_path):
    try:
        checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    except TypeError:  # older torch without the weights_only argument
        checkpoint = torch.load(checkpoint_path, map_location="cpu")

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
    return model, config, encode, decode, checkpoint


def sample(model, config, ids, max_new_tokens, temperature, top_k):
    """Autoregressively extend `ids` (shape 1 x T) and return the new id tensor."""
    for _ in range(max_new_tokens):
        context = ids[:, -config.context_length:]
        logits, _ = model(context)
        logits = logits[:, -1, :] / max(temperature, 1e-5)
        if top_k and top_k > 0:
            k = min(top_k, logits.size(-1))
            cutoff = torch.topk(logits, k).values[..., -1, None]
            logits = logits.masked_fill(logits < cutoff, float("-inf"))
        probs = torch.softmax(logits, dim=-1)
        next_id = torch.multinomial(probs, num_samples=1)
        ids = torch.cat((ids, next_id), dim=1)
    return ids


def main():
    args = parse_args()
    torch.manual_seed(args.seed)
    model, config, encode, decode, checkpoint = load_model(args.checkpoint)
    step = checkpoint.get("step", "?")
    val_loss = checkpoint.get("val_loss", float("nan"))

    @torch.no_grad()
    def generate(prompt, max_new_tokens=args.max_new_tokens, temperature=args.temperature):
        ids = torch.tensor([encode(prompt)], dtype=torch.long)
        if ids.size(1) == 0:
            ids = torch.zeros((1, 1), dtype=torch.long)
        ids = sample(model, config, ids, max_new_tokens, temperature, args.top_k)
        return decode(ids[0].tolist())

    if not args.prompt:
        print(f"DILEEP-GPT ready (step {step}, val loss {val_loss:.3f}). Type 'exit' to quit.")
        while True:
            prompt = input("\nYou: ")
            if prompt.strip().lower() == "exit":
                break
            print("\nDILEEP-GPT:", generate(prompt))
        return

    lines = [
        f"DILEEP-GPT samples  (checkpoint: {args.checkpoint}, step {step}, val loss {val_loss:.4f})",
        f"temperature {args.temperature}, top_k {args.top_k}, seed {args.seed}, "
        f"{args.max_new_tokens} new characters per prompt",
        "",
    ]
    for prompt in args.prompt:
        text = generate(prompt)
        print(f"=== PROMPT: {prompt!r} ===\n{text}\n")
        lines.append(f"=== PROMPT: {prompt!r} ===\n{text}\n")
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print(f"Wrote samples to {args.out}")


if __name__ == "__main__":
    main()
