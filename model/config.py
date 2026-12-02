class GPTConfig:
    def __init__(self):
        self.context_length = 128
        self.embedding_dim = 128
        self.num_heads = 4
        self.num_layers = 4
        self.ffn_dim = 512
        self.dropout = 0.1
        self.batch_size = 2
        self.learning_rate = 3e-4
        self.max_iters = 500
        self.eval_interval = 50
        self.eval_batches = 10
