# Spoken surnames

`names/<slug>.ogg` is one clip per distinct Latin spelling of a surname in `data/names/*.json`.
The `<slug>` is the Latin spelling lower-cased, without accents, every run of other characters turned into `-`.

The clips are made on the owner's machine with `tools/make-name-voice.py`; players only download the audio and never run a speech model.

| Part | Licence | Checked |
| --- | --- | --- |
| Kokoro-82M model and voices (`bm_george`) | Apache-2.0 | model card on huggingface.co/hexgrad/Kokoro-82M, 2026-12-24 |
| kokoro-onnx (the runner) | MIT | LICENSE of github.com/thewh1teagle/kokoro-onnx, 2026-12-24 |
| espeak-ng (turns text into phonemes inside the runner) | GPL-3.0 | from memory, not re-checked; it is only a tool of the generation, its code is not distributed here |
