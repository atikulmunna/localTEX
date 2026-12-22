import { HighlightStyle, StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { highlightTree, tags } from "@lezer/highlight";

export const latex = StreamLanguage.define(stex);
/** The colours are in styles.css, so the version history can use them outside an editor. */
export const latexHighlights = HighlightStyle.define([
  {
    tag: [tags.tagName, tags.keyword, tags.function(tags.variableName)],
    class: "tex-command",
  },
  {
    tag: [tags.atom, tags.number, tags.string, tags.special(tags.variableName)],
    class: "tex-value",
  },
  { tag: tags.comment, class: "tex-comment" },
  { tag: [tags.bracket, tags.punctuation], class: "tex-bracket" },
  { tag: tags.invalid, class: "tex-invalid" },
]);

/** Splits a line where its colour changes. */
export function colorLine(line: string): { text: string; color: string }[] {
  const pieces: { text: string; color: string }[] = [];
  let end = 0;
  const add = (to: number, color: string) => {
    if (to > end) pieces.push({ text: line.slice(end, to), color });
    end = Math.max(end, to);
  };
  highlightTree(latex.parser.parse(line), latexHighlights, (from, to, color) => {
    add(from, "");
    add(to, color);
  });
  add(line.length, "");
  return pieces;
}
