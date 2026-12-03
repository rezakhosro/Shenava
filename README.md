# Shenava / شنوا

Browser-based Persian speech-to-text. No account, no install — the microphone input is transcribed on your own device, nothing is uploaded.
Live app: **https://farazheh.com/shenava/**

This repository hosts:

1. a pinned copy of the **Shenava-Rizeh-v1.5** speech model, so users on networks where Hugging Face is unreachable can still download it, and
2. the full source of the web app (`web/`).

## Model

- File: `shenava-rizeh-v1.5.tzf` — 34,619,127 bytes
- SHA-256: `e04254685527e8d8a708d0cfd2e0dc18d1a589a002e9beb898057c6904dfd78a` (also in `shenava-rizeh-v1.5.tzf.sha256`)
- Direct download: <https://raw.githubusercontent.com/rezakhosro/Shenava/main/shenava-rizeh-v1.5.tzf>
- Original (Hugging Face, pinned commit `1ffa079`): <https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.5>

## Web app

`web/` is the source of the page served at farazheh.com/shenava — `index.html`, `worker.js`, service worker, PWA manifest, icons and assets, exactly as deployed (the model file itself is kept in the repository root instead of `web/`).

## Credits

- **Speech model** Shenava-Rizeh-v1.5 by رضا سیار (Reza2kn on Hugging Face) — GPL-3.0.
- **Recognition engine** [tinyasr](https://github.com/dkaraush/tinyasr) by Danil Karaush — GPL-3.0 (`web/tinyasr.wasm` is built from it).
- **Voice activity detection** [Silero VAD](https://github.com/snakers4/silero-vad) (`web/silero_vad.onnx`) — MIT License (text in `web/fonts/SILERO-LICENSE-MIT.txt`).
- **Web app design and development**: خسرو رضا — Farazheh.

## License

GPL-3.0 — see [LICENSE](LICENSE). All redistributed components remain under their original licenses as noted above.
