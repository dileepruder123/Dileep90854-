import torch.nn as nn


class FeedForward(nn.Module):
    def __init__(self, config):
        super().__init__()
        self.network = nn.Sequential(
            nn.Linear(config.embedding_dim, config.ffn_dim),
            nn.GELU(),
            nn.Linear(config.ffn_dim, config.embedding_dim),
            nn.Dropout(config.dropout),
        )

    def forward(self, x):
        return self.network(x)
