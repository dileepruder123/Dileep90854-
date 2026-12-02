# DILEEP-GPT

A small educational decoder-only Transformer trained from **random initialization** on your own text. It does not download pretrained model weights.

## Setup (Ubuntu)
```bash
cd ~/DILEEP-GPT
python3.10 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```
If Python 3.10 is unavailable, check `python3 --version` and create the venv with that installed version.

## Dataset
Put your own or openly licensed `.txt` files in `data/raw/`. The included `training.txt` is only a tiny example; it is not enough for useful language generation. More clean text gives better results.

## Test, train, generate
```bash
python -m training.smoke_test
python -m training.train
python -m outputs.generate
```
Type `exit` to stop generation.

## Low-resource settings
If training is too slow or memory use is high, edit `model/config.py`:
```python
self.context_length = 64
self.embedding_dim = 64
self.num_heads = 4
self.num_layers = 2
self.ffn_dim = 256
self.batch_size = 1
```
`embedding_dim` must be divisible by `num_heads`.

This is a small learning project, not a production LLM. It uses a character-level tokenizer, has no pretrained knowledge, and CPU training may be slow.
