import { marked } from "marked";
import { markedTerminal } from "marked-terminal";
import chalk from "chalk";

// identity for removing some default styles that clash with various terminal themes
const id = (s: string) => s;

(marked as any).use(
  markedTerminal({
    reflowText: false,
    width: 80,
    // use plain bold/color (no double-dim) so it's readable everywhere
    firstHeading: chalk.bold.cyan,
    heading: chalk.bold.cyan,
    codespan: chalk.yellow,
    code: chalk.yellow,
    blockquote: chalk.italic,
    strong: chalk.bold,
    em: chalk.italic,
    link: chalk.cyan.underline,
    // leave list bullets as-is (was gray before — hard to see)
    listitem: id,
    paragraph: id,
    hr: chalk.dim,
  } as any),
);

export function renderMarkdown(content: string): string {
  try {
    return (marked.parse(content) as string).trimEnd();
  } catch {
    return content;
  }
}
