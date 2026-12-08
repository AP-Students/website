// Shared by the actual article/question renderers and import diagnostics.
export const katexMacros = {
  "\\unit": "\\,\\mathrm{#1}",
  "\\qty": "#1\\,\\mathrm{#2}",
  "\\Integer": "\\mathbb{Z}",
  "\\Natural": "\\mathbb{N}",
  "\\Real": "\\mathbb{R}",
  // No literal dollar sign: the $@...$ splitter treats "$" as a math delimiter.
  "\\mathdollar": "\\text{\\textdollar}",
};
