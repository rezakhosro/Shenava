# Shenava / شنوا

Browser-based Persian speech-to-text. No account, no install — the microphone input is transcribed on your own device, nothing is uploaded.
Live app: **https://farazheh.com/shenava/**

This repository hosts:

1. a pinned copy of the **Shenava-Rizeh-v1.6** speech model, so users on networks where Hugging Face is unreachable can still download it, and
2. the full source of the web app (`web/`).

## Model

- File: `shenava-rizeh-v1.6.tzf` — 34,619,127 bytes
- SHA-256: `df181fd7664592c013d0b8346f41331be16c50ddc7ddea8c38bbc3abe9965fc1` (also in `shenava-rizeh-v1.6.tzf.sha256`)
- Direct download: <https://raw.githubusercontent.com/rezakhosro/Shenava/main/shenava-rizeh-v1.6.tzf> (the live page uses a pinned commit, tag `live-model-pin`, and checks the SHA-256 before use)
- Original (Hugging Face, pinned commit `c977a3e`): <https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.6>

## Web app

`web/` is the source of the page served at farazheh.com/shenava — `index.html`, `about.html`, `app.js`, `app.css`, `worker.js`, service worker, PWA manifest, icons and assets, exactly as deployed (the model file itself is kept in the repository root instead of `web/`).

## Credits

- **Speech model** Shenava-Rizeh-v1.6 by رضا سیار (Reza2kn on Hugging Face) — GPL-3.0.
- **Recognition engine** [tinyasr](https://github.com/dkaraush/tinyasr) by Danil Karaush — GPL-3.0 (`web/tinyasr.wasm` is built from it).
- **Voice activity detection** [Silero VAD](https://github.com/snakers4/silero-vad) (`web/silero_vad.onnx`) — MIT License (text in `web/fonts/SILERO-LICENSE-MIT.txt`).
- **Web app design and development**: خسرو رضا — Farazheh.

## License

GPL-3.0 — see [LICENSE](LICENSE), with the additional terms in [ADDITIONAL-TERMS.md](ADDITIONAL-TERMS.md) (the Farazheh credit must stay visible; names and logos are not licensed, see [TRADEMARKS.md](TRADEMARKS.md)). All redistributed components remain under their original licenses as noted above.
