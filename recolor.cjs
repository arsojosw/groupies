// Shared by the batch script and the client files: fixed greys -> the table's colours
// sub text: color "#444/#555/#666/#777/#888/#999" -> var(--vtt-subtext)
// borders: "solid #ccc/#ddd/#eee/#e3e3e3/#f0f0f0" -> var(--vtt-border)
function recolor(s) {
  return s
    .replace(/(?<![A-Za-z])color: "#(444|555|666|777|888|999)"/g, 'color: "var(--vtt-subtext, #$1)"')
    .replace(/solid #(ccc|ddd|eee|e3e3e3|f0f0f0|e8e8e8)\b/g, "solid var(--vtt-border, #$1)");
}
module.exports = { recolor };
