import torch
from model.config import GPTConfig
from model.transformer import GPTLanguageModel


def main():
    config = GPTConfig()
    config.vocab_size = 100
    model = GPTLanguageModel(config)
    x = torch.randint(0, config.vocab_size, (2, 32))
    y = torch.randint(0, config.vocab_size, (2, 32))
    logits, loss = model(x, y)
    print("Logits shape:", tuple(logits.shape))
    print("Loss:", round(loss.item(), 4))
    print("Architecture test passed.")


if __name__ == "__main__":
    main()
