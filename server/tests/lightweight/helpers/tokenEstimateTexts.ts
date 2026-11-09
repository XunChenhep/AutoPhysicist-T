// Real-text samples for the local token estimate (M9 review, G6). Written for these tests, in the kinds of text the
// lightweight requests carry: English prose, a research note, LaTeX source with mathematics, BibTeX, a search listing
// and a hex excerpt. They are not copied from any work; the names, identifiers and DOIs (prefix 10.0000) are invented
// and refer to no real paper. Each sample's gpt2Tokens is its count under the GPT-2 byte-level BPE (vocab.json and
// merges.txt of facebook/opt-125m, Hugging Face tokenizers 0.22.2 ByteLevelBPETokenizer, no special tokens), counted
// offline once; sha256 pins the text that was counted. The counting script and its output are kept with the M9
// analysis (output/lightweight-impl/M9/analysis/g6-token-estimate/, ignored by git).

export interface TokenEstimateSample {
  name: string;
  /** Kind of text: prose is English sentences; markup is TeX, BibTeX, listings and hex. */
  kind: "prose" | "markup";
  text: string;
  sha256: string;
  gpt2Tokens: number;
}

const PROSE_GENERAL = `The ferry that crosses the river below the old town runs every forty minutes in summer and every hour once the leaves have turned. Most of the people who ride it have done so for years, and they tend to stand in the same places: the commuters near the ramp so that they can be first off, the cyclists along the rail with their bags hooked over the handlebars, and a few older passengers on the bench behind the wheelhouse, where the wind does not reach.

The crossing itself takes eleven minutes. For the first half the boat works against the current, angling upstream so that it will drift onto the landing rather than past it, and the engine note is low and steady. Then the pilot eases off, the bow swings a little, and the far bank, which has been a grey line of willows, turns into separate trees, a boathouse with a green door, and the painted post that marks the channel.

Nobody who lives here thinks of the ferry as an attraction. It is simply the shortest way to the market on the other side, and on market days the deck fills with crates of apples, folded tables and the occasional dog. Visitors notice other things. They notice that the deckhand knows almost everyone by name, that he never seems to hurry, and that the ropes he throws land exactly where he meant them to.

There was talk, some years ago, of building a bridge. The council published drawings, held two meetings in the school hall and asked for comments. People wrote in to say that a bridge would bring more traffic through the narrow streets, that the view from the quay would be spoiled, and that the ferry was, after all, perfectly good. Others wrote to say that it was not perfectly good when the river flooded in February and the service stopped for a week. In the end the money went to repairing the sea wall instead, and the drawings were put away.

In the evening the last crossing leaves at a quarter past nine. By then the light has gone amber over the water, the gulls have settled on the pilings, and the few passengers who are left tend to talk more quietly than they did in the morning. The pilot switches on the lamp at the stern, checks the gauges one more time, and sounds the horn twice before casting off, which is not strictly required but has always been done.
`;

const PROSE_NOTE = `This note records what the calculation of the previous stage established and what it left open. The table of results was produced by the script in files/scan.py, which evaluates the model on a grid of forty points in each direction and writes one row per point to files/scan.csv. Two checks were made before the table was used.

First, the values at the edge of the grid were compared with the limiting forms given in the source. They agree to within the tolerance stated there, except at the three largest values of the coupling, where the difference grows to about four percent. The source does not claim that its limiting forms hold in that region, so the difference is recorded rather than treated as an error, but any statement that depends on those three rows should say so.

Second, the grid was refined by a factor of two in the direction where the results change fastest, and the scan was repeated. The central values moved by less than one part in a thousand, and the location of the maximum did not change within the resolution of the coarse grid. The refined run took about six times as long, so the coarse grid is kept for the remaining work and the refined run is kept as a check.

Three questions remain open. It is not yet clear whether the small dip near the middle of the range is a feature of the model or an effect of the interpolation used to fill two missing points; the next stage should either compute those points directly or state that the dip is not interpreted. The source quotes an uncertainty for its input parameters but does not say how it was obtained, and the scan has so far used the central values only. Finally, the comparison with the earlier work cited in the source has not been made, because the tables of that work were not available in the materials of this stage.

None of these questions changes the main result of the stage, which is that the quantity of interest is positive across the whole grid and has a single maximum. They do limit how precisely the position of that maximum can be quoted. Until the missing points are computed and the parameter uncertainty is propagated, the position should be given with the grid spacing as its uncertainty, and the text should say that the spacing, not a statistical error, sets that uncertainty.
`;

const TEX = String.raw`\section{Partition function of a single oscillator}
\label{sec:oscillator}

We consider a one-dimensional harmonic oscillator with Hamiltonian
\begin{equation}
  H = \frac{p^2}{2m} + \frac{1}{2} m \omega^2 x^2 ,
  \label{eq:hamiltonian}
\end{equation}
whose energy levels are $E_n = \hbar\omega\,(n + \tfrac{1}{2})$ for $n = 0, 1, 2, \dots$.
The canonical partition function at temperature $T = 1/(k_B \beta)$ is a geometric series,
\begin{align}
  Z(\beta) &= \sum_{n=0}^{\infty} e^{-\beta E_n}
            = e^{-\beta\hbar\omega/2} \sum_{n=0}^{\infty} \left( e^{-\beta\hbar\omega} \right)^{n} \nonumber \\
           &= \frac{1}{2\sinh(\beta\hbar\omega/2)} .
  \label{eq:Z}
\end{align}
The mean energy follows from $\langle E \rangle = -\partial_\beta \ln Z$,
\begin{equation}
  \langle E \rangle = \frac{\hbar\omega}{2} \coth\!\left( \frac{\beta\hbar\omega}{2} \right),
  \label{eq:energy}
\end{equation}
and the heat capacity $C = \partial \langle E \rangle / \partial T$ and entropy $S = k_B (\ln Z + \beta \langle E \rangle)$ are
\begin{align}
  \frac{C}{k_B} &= \left( \frac{\beta\hbar\omega}{2} \right)^{2} \frac{1}{\sinh^{2}(\beta\hbar\omega/2)} , \label{eq:C} \\
  \frac{S}{k_B} &= \frac{\beta\hbar\omega}{2} \coth\!\left( \frac{\beta\hbar\omega}{2} \right) - \ln\!\left[ 2\sinh\!\left( \frac{\beta\hbar\omega}{2} \right) \right] . \label{eq:S}
\end{align}
At high temperature, $\beta\hbar\omega \ll 1$, Eq.~\eqref{eq:energy} gives $\langle E \rangle \simeq k_B T + \mathcal{O}(\hbar^2\omega^2 \beta)$ and $C \to k_B$, the classical equipartition value; at low temperature the heat capacity vanishes as
\begin{equation}
  \frac{C}{k_B} \simeq (\beta\hbar\omega)^{2} \, e^{-\beta\hbar\omega} , \qquad \beta\hbar\omega \gg 1 .
\end{equation}
Table~\ref{tab:oscillator} lists the three quantities at a few temperatures; the values follow from Eqs.~\eqref{eq:energy}--\eqref{eq:S}.

\begin{table}[t]
  \centering
  \caption{Mean energy, heat capacity and entropy of one oscillator at temperatures $t = k_B T/\hbar\omega$.}
  \label{tab:oscillator}
  \begin{tabular}{cccc}
    \hline\hline
    $t$ & $\langle E \rangle/\hbar\omega$ & $C/k_B$ & $S/k_B$ \\
    \hline
    0.25 & 0.5187 & 0.3041 & 0.0931 \\
    0.5  & 0.6565 & 0.7241 & 0.4584 \\
    1    & 1.0820 & 0.9207 & 1.0407 \\
    2    & 2.0415 & 0.9794 & 1.7035 \\
    4    & 4.0208 & 0.9948 & 2.3889 \\
    \hline\hline
  \end{tabular}
\end{table}

For $N$ independent oscillators the partition function factorises, $Z_N = Z^N$, so that all extensive quantities are multiplied by $N$ (see, e.g., Refs.~\cite{Hartmann:2021xyz,Okafor:2019abc}).
`;

const BIBTEX = String.raw`@article{Hartmann:2021xyz,
    author = "Hartmann, Lena and Okafor, Chidi and Nakamura, Ren",
    title = "{Finite-size corrections to the heat capacity of coupled oscillator chains}",
    eprint = "2103.99901",
    archivePrefix = "arXiv",
    primaryClass = "cond-mat.stat-mech",
    doi = "10.0000/synthetic.2021.0457",
    journal = "Synth. Rev. E",
    volume = "103",
    number = "4",
    pages = "044112",
    year = "2021"
}

@article{Okafor:2019abc,
    author = "Okafor, Chidi and Lindqvist, Maja",
    title = "{Low-temperature expansion of oscillator thermodynamics beyond the leading exponential}",
    eprint = "1907.99902",
    archivePrefix = "arXiv",
    primaryClass = "cond-mat.stat-mech",
    doi = "10.0000/synthetic.2019.1180",
    journal = "Synth. J. Stat. Mech.",
    volume = "2019",
    pages = "083204",
    year = "2019"
}

@book{Varga:2015,
    author = "Varga, Tamás and Pereira, Ana",
    title = "{Statistical Mechanics of Simple Systems}",
    publisher = "Example University Press",
    address = "Springfield",
    edition = "2",
    isbn = "978-0-00-000000-2",
    year = "2015"
}

@inproceedings{Nakamura:2023qrs,
    author = "Nakamura, Ren and Brennan, Siobhan and Dubois, Élise and Hartmann, Lena",
    title = "{Numerical partition functions on nonuniform grids}",
    booktitle = "{Proceedings of the Example Workshop on Computational Methods}",
    eprint = "2309.99903",
    archivePrefix = "arXiv",
    primaryClass = "physics.comp-ph",
    doi = "10.0000/synthetic.2023.0091",
    pages = "91--104",
    year = "2023"
}

@article{Lindqvist:2024,
    author = "Lindqvist, Maja and Varga, Tamás",
    collaboration = "Example Collaboration",
    title = "{Comparison of three interpolation schemes for tabulated thermodynamic functions}",
    eprint = "2402.99904",
    archivePrefix = "arXiv",
    primaryClass = "physics.data-an",
    reportNumber = "EX-TH-2024-017",
    doi = "10.0000/synthetic.2024.2203",
    journal = "Synth. Comput. Phys. Commun.",
    volume = "297",
    pages = "109077",
    year = "2024"
}
`;

const LISTING = `arXiv returned 4 records of 37 available for the query; titles, authors, dates, identifiers and abstracts only, not full text, and not an exhaustive search.
Query: all:"coupled oscillator" AND all:"heat capacity"

1. Finite-size corrections to the heat capacity of coupled oscillator chains
   arXiv 2103.99901v2 · https://arxiv.org/abs/2103.99901v2
   Authors: Lena Hartmann, Chidi Okafor, Ren Nakamura · First version 2021-03-08 · This version 2021-06-21
   Abstract: We compute the leading finite-size corrections to the heat capacity of a chain of N harmonic oscillators with nearest-neighbour coupling and periodic boundary conditions. The corrections scale as 1/N at fixed temperature and change sign at a crossover temperature that we determine analytically. Numerical results for N up to 4096 agree with the expansion to better than 0.1%.

2. Low-temperature expansion of oscillator thermodynamics beyond the leading exponential
   arXiv 1907.99902v1 · https://arxiv.org/abs/1907.99902v1
   Authors: Chidi Okafor, Maja Lindqvist · First version 2019-07-15
   Abstract: The low-temperature heat capacity of an oscillator is dominated by a single exponential. We derive the next three terms of the expansion and show where the truncated series fails.

3. Numerical partition functions on nonuniform grids
   arXiv 2309.99903v3 · https://arxiv.org/abs/2309.99903v3
   Authors: Ren Nakamura, Siobhan Brennan, Élise Dubois, Lena Hartmann · First version 2023-09-04 · This version 2024-01-30
   Abstract: Tabulated partition functions are often interpolated on grids that are uniform in temperature. We compare uniform, logarithmic and adaptive grids for four model systems and give error bounds for each.

4. Comparison of three interpolation schemes for tabulated thermodynamic functions
   arXiv 2402.99904v1 · https://arxiv.org/abs/2402.99904v1
   Authors: Maja Lindqvist, Tamás Varga and 6 more (8 authors) · First version 2024-02-12
   Abstract: Linear, cubic-spline and rational interpolation are compared on tabulated entropy and heat capacity; rational interpolation has the smallest error near phase-transition-like features.

The responses are kept in tool-receipts/call-5f2c9a1e-op-03/. The listing is kept at sources/search-arxiv-5f2c9a1e/results.md.
`;

/** Hex of the head and tail bytes of a gzip file, as the request renders a binary file (materials.ts, binaryExcerpt). */
const HEX = `bytes 0-160 of files/notes.txt.gz (hex): 1f 8b 08 00 00 00 00 00 02 0a ed 96 4b 92 e3 36 0c 86 f7 3e 05 0e e0 72 0e 90 fd 54 cd 26 9b 74 0e 00 93 90 85 6a 8a d0 00 50 bb 7d fb 14 48 ca ed 9e 9c 20 55 da 8a 02 88 c7 87 9f 78 9b d9 a0 8a 13 28 25 d1 6c 70 9f d1 c1 67 82 84 25 6d 05 9d a5 82 4c ed d3 aa f4 c1 b2 19 98 e3 8d 80 cc f1 5a d8 66 ca 80 35 77 53 76 28 34 39 c8 4a f5 02 6f 33 41 fc 44 e1 42 c9 b6 e2 06 77 34 58 55 f2 96 28 c3 f5 d1 5c 5b 52 5e 1d b8 c2 c4 85 ec 0f 4b 58 2f eb e3 0c f7 99 d3 0c f4 81 65 43 27
bytes 910-1070 of files/notes.txt.gz (hex): 6a 6b d1 aa 94 d8 a8 f4 87 b4 3b de 67 19 fd 29 00 d1 af eb 80 22 5f e0 9f ea 5c c6 1c bc 62 0a 38 9e a7 cd c7 b3 de bc ee 98 7c 43 89 db 3b be e2 2d 04 ec fc fd fa 41 f7 95 c6 53 f6 ec 74 cb cf 56 4c 71 27 5a 63 f1 c5 e9 17 61 de 46 e5 4b a2 9f 35 1d c6 e7 de db 36 18 6c ce 09 cb fe 16 18 f9 e8 c1 8b e7 cb e9 ed d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 8e 6d e7 d8 76 fe b7 db ce bf 73 f5 eb 60 ca 1a 00 00
`;

export const TOKEN_ESTIMATE_SAMPLES: readonly TokenEstimateSample[] = [
  { name: "prose (narrative)", kind: "prose", text: PROSE_GENERAL, sha256: "7ee1c73f233a7e33f43a6b60147a2ba1d410eb24d527ba913130ac77293c39d1", gpt2Tokens: 486 },
  { name: "prose (research note)", kind: "prose", text: PROSE_NOTE, sha256: "804cb81f02e51421cf0f9143deffea1f14ad6d3f25e1f6f9fee9137ccd162f53", gpt2Tokens: 463 },
  { name: "LaTeX source", kind: "markup", text: TEX, sha256: "7a9b008a70b3c72d0437f809c00fd8d75a7a8870c097f7b54e89a26336742d52", gpt2Tokens: 1169 },
  { name: "BibTeX", kind: "markup", text: BIBTEX, sha256: "9e07dd7e6c7e75214ab6b84e64c8959ae6a1a5bdd03b2e8eac9be3f516128f40", gpt2Tokens: 815 },
  { name: "search listing", kind: "markup", text: LISTING, sha256: "6232e810341e308dd638cc6b2f065400aa0a90f56f04f2a7df2e69226502e68a", gpt2Tokens: 631 },
  { name: "hex excerpt", kind: "markup", text: HEX, sha256: "0803f0420c6f1ac79fc87e6c09f07f49117d503bbfb7e62ff4cc15f4130db06d", gpt2Tokens: 523 },
];
