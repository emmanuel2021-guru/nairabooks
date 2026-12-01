# Naira sign font

`naira-inter-*.ttf` hold one character: the naira sign (U+20A6) from
[Inter](https://rsms.me/inter/), licensed under the SIL Open Font License 1.1.
They are subsets of the Google Fonts build, one file per weight (400–800).

Plus Jakarta Sans (the UI font) draws ₦ with a single bar; the correct sign has two.
`layout.tsx` loads these files as `--font-naira` and every font stack lists it first,
so only ₦ comes from Inter.
