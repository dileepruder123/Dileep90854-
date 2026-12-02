# DILEEP-GPT

A small educational decoder-only Transformer (GPT) trained **from random initialization** on your own text. It downloads no pretrained weights, uses a character-level tokenizer, and trains comfortably on a CPU.

The repository ships with the complete text of Shakespeare's *Hamlet* plus a pipeline that **cleans** the raw scrape, **trains** the model on it, and **generates** new "Shakespearean" text from the result.

## Project layout

```
model/             GPT architecture: attention, feed-forward, transformer block, config
training/          prepare_data.py (raw -> clean text), train.py, smoke_test.py
outputs/           generate.py (interactive or one-shot sampling), samples, training log
data/raw/          untouched source text, exactly as copied from the web page
data/processed/    cleaned text written by training/prepare_data.py
checkpoints/       best_model.pt + vocab.json written by training (git-ignored)
```

## Setup (Ubuntu)

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```

If `python3 -m venv` is missing, install it with `sudo apt install python3-venv`. Any Python 3.9+ works; the run recorded here used Python 3.11.2 and torch 2.5.1 on CPU.

## Dataset: raw -> processed

`data/raw/training.txt` is the full text of *Hamlet* as copied from the Open Source Shakespeare web page. As scraped it contains a lot of things a language model should not learn from:

- page chrome: "SEARCH TEXTS", "print/save", the table of contents, "^ Play menu"
- navigation lines between scenes: `---`, `next scene .`, `. previous scene`
- a line number glued onto the end of every fifth line (`Bernardo?5`, `...fought with nature205`)
- the site footer (licence, copyright, "Privacy policy")

`training/prepare_data.py` removes all of that and keeps only the play - title, act/scene headings, stage directions and speeches:

```bash
python -m training.prepare_data
# data/raw/training.txt -> data/processed/training_clean.txt
#   characters: 181,271 -> 175,816
#   line_numbers_removed: 795   navigation_lines_removed: 77   scene_headings_kept: 20
```

The line numbers are removed with a running counter (the next expected number), so a genuine number at the end of a line would be kept and reported as a warning rather than silently deleted. Raw files are never modified, so the step can be re-run at any time.

`training/train.py` trains on `data/processed/*.txt` when that folder contains any `.txt` files, otherwise it falls back to `data/raw/*.txt`. Use `--data-dir` to point somewhere else. To add more text, simply drop extra `.txt` files into either folder - more clean text gives better results.

Licensing: Shakespeare's text is in the public domain. The raw file was copied from Open Source Shakespeare (George Mason University), whose compilations are licensed CC BY-NC 4.0 - keep that in mind if you redistribute the data.

## Test, prepare, train, generate

```bash
python -m training.smoke_test          # architecture check, needs no data
python -m training.prepare_data        # raw -> processed (once, or whenever raw changes)
python -m training.train               # ~12 min on a 2-core CPU; writes checkpoints/best_model.pt
python -m outputs.generate             # interactive: type a prompt, get a continuation, 'exit' quits
```

Useful flags:

```bash
# shorter / cheaper run
python -m training.train --max-iters 1000 --batch-size 16 --threads 2 --seed 1337

# one-shot sampling for several prompts, written to a file
python -m outputs.generate --prompt "To be, or not to be" --prompt "Hamlet. " \
    --max-new-tokens 400 --temperature 0.8 --top-k 40 --out outputs/sample_generation.txt
```

`checkpoints/*.pt` and `checkpoints/vocab.json` are git-ignored on purpose (binary, a few MB); re-run `training.train` to recreate them. The checkpoint stores the model weights, the vocabulary, the model config, the step/val-loss it was saved at and the full loss history.

## Results on Hamlet (default settings)

See `outputs/training_log.txt` for the loss curve and `outputs/sample_generation.txt` for generated samples. Summary of the run committed here:

| | |
|---|---|
| Data | `data/processed/training_clean.txt` – 175,816 characters; 76-entry character vocabulary (75 characters + `<unk>`) |
| Split | 158,233 training / 17,582 validation characters (contiguous 90/10; the validation part is the end of Act V) |
| Model | 819,456 parameters (4 layers, embedding 128, 4 heads, FFN 512, context 128) |
| Optimisation | 3,000 steps × batch 32 × 128 tokens = 12.3M tokens (~78 passes over the text); AdamW, peak lr 6e-4, 100-step warmup then cosine decay to 6e-5, gradient clip 1.0 |
| Wall time | ≈ 12 minutes, CPU only (2 threads on an Intel Xeon 2.6 GHz), well under 1 GB RAM |
| Validation loss | 4.346 (random init) → 1.876 @ step 1000 → 1.671 @ step 2000 → **1.597 @ step 2900 (the saved checkpoint)** |
| Training loss | 1.409 at the final step |

Perplexity per character fell from ≈ 77 (uniform over the vocabulary) to ≈ 4.9. The train/val gap opens after ~1,500 steps because the model sees the same 158K characters ~78 times; the best-validation checkpoint is kept, so this does not hurt the saved model.

What the samples in `outputs/sample_generation.txt` show: the model has learned the play's *format* - speaker labels (`Hamlet.`, `Horatio.`, `Father's Ghost.`), stage directions (`Enter Ghost.`, `Exeunt`), blank-verse line breaks, punctuation habits and stock phrases (`Good my lord`, `my father's death`) - but most individual words are still near-words. That is the expected quality for a 0.8M-parameter character model trained on a single 176K-character play.

Ideas that would improve fluency, in order of payoff: add more clean text (other plays) to `data/processed/`; raise model capacity (`embedding_dim = 256`, `num_layers = 6`, `ffn_dim = 1024`) along with iterations; increase `context_length` to 256 so the model sees whole speeches.

## Low-resource settings

If training is too slow or memory use is high, edit `model/config.py`:

```python
self.context_length = 64
self.embedding_dim = 64
self.num_heads = 4
self.num_layers = 2
self.ffn_dim = 256
self.batch_size = 8
self.max_iters = 1000
```

`embedding_dim` must be divisible by `num_heads`. Lower `batch_size` / `max_iters` need no code changes - the defaults were chosen for a 2-core CPU.

This is a small learning project, not a production LLM. It uses a character-level tokenizer, has no pretrained knowledge, and with ~0.8M parameters it mostly learns spelling, speaker labels, blank-verse rhythm and stock phrases of the play it was trained on.
