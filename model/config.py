class GPTConfig:
    def __init__(self):
        # Model shape. embedding_dim must be divisible by num_heads.
        self.context_length = 128
        self.embedding_dim = 128
        self.num_heads = 4
        self.num_layers = 4
        self.ffn_dim = 512
        self.dropout = 0.1

        # Optimisation. These defaults are tuned for the ~176k-character Hamlet text on a
        # 2-core CPU (~12 minutes); see "Low-resource settings" in README.md for smaller values.
        self.batch_size = 32
        self.learning_rate = 6e-4      # peak learning rate after warmup
        self.max_iters = 3000
        self.eval_interval = 100
        self.eval_batches = 10
        self.warmup_iters = 100        # linear warmup steps before cosine decay starts
        self.min_lr_ratio = 0.1        # cosine decay floor, as a fraction of learning_rate
