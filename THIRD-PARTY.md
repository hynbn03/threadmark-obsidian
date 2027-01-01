# Included libraries

Record Studio embeds the license texts for its bundled editor and visualization libraries in its own main.js, including dependencies:

- [CodeMirror 6](https://github.com/codemirror/dev) and [Lezer](https://github.com/lezer-parser) (MIT), including language modes.
- [Chart.js](https://github.com/chartjs/Chart.js) (MIT), [Papa Parse](https://github.com/mholt/PapaParse) (MIT).
- MathJax and Mermaid previews use the host application APIs; neither engine is redistributed here.

- Pretendard Variable 1.3.9 (SIL OFL-1.1): [source](https://github.com/orioncactus/pretendard). The original WOFF2 and license are included in `main.js`.

- ical.js 2.2.1 (MPL-2.0): [upstream source](https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz). The unmodified library source is also included in `licenses/ical.js/lib`.
- @date-fns/tz 1.5.0 (MIT): [source](https://github.com/date-fns/tz)
- ko-chrono 0.6.0 (MIT): [source](https://github.com/jwn7/ko-chrono)
- vanilla-picker (ISC): [source](https://github.com/Sphinxxxx/vanilla-picker)

See `licenses/` in the installation archive for license texts.
