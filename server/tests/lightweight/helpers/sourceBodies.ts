// Constructed stage bodies of Source Resolution / Source Digest and Source Formula Ledger in the recommended
// structure (M7 reading versions with source and formula appendices). Engineering fixtures: the physics is
// schematic, the source is fictitious and nothing here is research; they carry what an appendix must keep
// readable (Greek letters, sub- and superscripts, equation numbers, a table, inline and display formulas,
// locations in several forms, a formula the body marks as uncertain and a notation outside the math grammar).

export const FIXTURE_NOTE = "Constructed engineering fixture (M7): a fictitious source, not research.";

export const DIGEST_BODY = `## At a glance

${FIXTURE_NOTE} The source (a fictitious TeX preprint, version 2) studies a lattice-inspired equation of state and its baryon-number susceptibilities.

## Source representation

TeX source, main file \`main.tex\` (412 lines) and \`sections/results.tex\` (230 lines), extracted from the source archive; the PDF was not used.

## Summary

The source starts from the grand partition function
$$Z(T, \\mu_B) = \\sum_{n} \\exp\\!\\left[-\\beta\\,(E_n - \\mu_B N_n)\\right], \\qquad \\beta = 1/T,$$
given as Eq. (1) in main.tex lines 40-42, and defines the pressure through Eq. (2):

$$\\frac{P}{T^4} = \\frac{1}{V T^3} \\ln Z(T, \\mu_B) \\tag{2}$$

The susceptibilities are the Taylor coefficients (Eq. (5), main.tex lines 118-121):
$$\\chi_n^B = \\frac{\\partial^n (P/T^4)}{\\partial (\\mu_B/T)^n}\\bigg|_{\\mu_B = 0}$$

The central claim is a crossover temperature $T_c \\approx 156.5 \\pm 1.5\\,\\mathrm{MeV}$ (Table 2, Sec. 4.1).

## Claims made by the source

- The ratio $\\chi_4^B/\\chi_2^B$ approaches the hadron-resonance-gas value 1 below $T_c$ (Sec. 4.2, Fig. 3); shown by a fit, not derived.
- The curvature $\\kappa_2 = 0.012(4)$ of the crossover line (Eq. (9), sections/results.tex lines 55-58) is asserted with a fitted error.
- A sign convention: $\\mu_Q$ enters with $+Q\\mu_Q$ in Eq. (6), but with $-Q\\mu_Q$ in Appendix B; both locations are recorded, nothing is corrected.

## Formula ledger priorities

1. Eq. (1) and Eq. (2): the definitions every later formula depends on.
2. Eq. (7): the parametrization of $\\chi_2^B(T)$ used for the fit. Eq. (7) is garbled in the extracted text: the exponent of the second term is lost (sections/results.tex lines 12-14); the formula below is as far as it could be read, not a reconstruction.

$$\\chi_2^B(T) = \\frac{a_0 + a_1 t + a_2 t^{?}}{1 + b_1 t}, \\qquad t = \\frac{T - T_c}{T_c}$$

3. Eq. (9) for the curvature.

## Limitations and unknowns

- Appendix C (numerical tables) was not read.
- The value of $a_2$ in Eq. (7) could not be extracted: it appears only as an image in the PDF (page 9).
- A notation outside common LaTeX, $\\eosmacro{T}$, is kept as written.

## Reading coverage

main.tex lines 1-412 read in full; sections/results.tex lines 1-120 read, lines 121-230 not read.
`;

export const LEDGER_BODY = `## Overview

${FIXTURE_NOTE} The ledger lists the formulas of the fictitious source that later stages may use, in the source's own notation.

## Coverage

Equations (1)-(9) of main.tex and sections/results.tex; Appendix B and Appendix C not covered.

## Equations

| ID | Formula | Location | Status |
| --- | --- | --- | --- |
| L1 | $Z = \\sum_n e^{-\\beta (E_n - \\mu_B N_n)}$ | Eq. (1), main.tex lines 40-42 | quoted |
| L2 | $P/T^4 = (V T^3)^{-1} \\ln Z$ | Eq. (2), main.tex lines 55-56 | quoted |
| L3 | $\\chi_n^B = \\partial^n (P/T^4) / \\partial \\hat{\\mu}_B^n$ | Eq. (5), main.tex lines 118-121 | quoted |
| L4 | $\\epsilon = 3P + T^5 \\,\\partial_T (P/T^4)$ | derived here from L2 | derived in this ledger |

The trace anomaly used later, derived here from L2 and not a quotation:
$$\\frac{\\epsilon - 3P}{T^4} = T\\, \\frac{\\partial}{\\partial T}\\left(\\frac{P}{T^4}\\right)$$

Eq. (3), main.tex lines 70-72, relates the entropy density to the pressure:
$$s = \\left(\\frac{\\partial P}{\\partial T}\\right)_{\\mu_B}$$

## Parameters and quantities

| Symbol | Value | Location | Note |
| --- | --- | --- | --- |
| $T_c$ | $156.5 \\pm 1.5\\,\\mathrm{MeV}$ | Table 2 | fitted to the peak of $\\chi_2^B$ |
| $\\kappa_2$ | $0.012(4)$ | Eq. (9), sections/results.tex lines 55-58 | fitted, error as given |
| $a_0, a_1$ | $0.31, -0.12$ | Table 3 | calibrated on the lattice points of Fig. 2 |

## Statements and constraints

- Stefan-Boltzmann limit: $P/T^4 \\to 19\\pi^2/36$ for $T \\to \\infty$ (Sec. 2.3); stated, not derived in the source.
- Eq. (7) is uncertain: the exponent of $a_2 t$ is garbled in the extracted text (sections/results.tex lines 12-14). As read: $\\chi_2^B = (a_0 + a_1 t + a_2 t^{?})/(1 + b_1 t)$.

## Source consistency findings

- The sign of $Q\\mu_Q$ differs between Eq. (6) (main.tex line 101) and Appendix B; both are recorded, neither is corrected here.

## Notes for later use

A long formula for the layout of the appendix:
$$\\frac{P}{T^4} = \\frac{19\\pi^2}{36} - \\frac{\\pi^2}{2} \\sum_{f} \\left(\\frac{m_f}{T}\\right)^2 K_2\\!\\left(\\frac{m_f}{T}\\right) + \\sum_{k=1}^{6} c_k \\left(\\frac{T_c}{T}\\right)^{k} + \\alpha_s \\left(\\frac{T}{\\Lambda_{\\overline{\\mathrm{MS}}}}\\right) \\left[1 + \\frac{\\mu_B^2}{\\pi^2 T^2}\\right]$$
`;
