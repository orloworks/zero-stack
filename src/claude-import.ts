import { homedir } from "node:os";
import { resolve } from "node:path";

export const AGENTS_IMPORT = "@AGENTS.md\n\n";

// Claude Code accepts @path in prose and skips Markdown code spans and fenced blocks.
// https://code.claude.com/docs/en/memory#import-additional-files
export function importsAgents(text: string, dir: string): boolean {
  const endLine = (content: string) => `${content}\n`;
  const skip = () => " ";
  const prose = Bun.markdown.render(text, {
    code: skip, codespan: skip, html: skip,
    paragraph: endLine, heading: endLine, listItem: endLine, th: endLine, td: endLine,
  });
  const agents = resolve(dir, "AGENTS.md");
  for (const [, token] of prose.matchAll(/(?:^|\s)@((?:\\ |\S)+)/g)) {
    const path = token!.replaceAll("\\ ", " ");
    const target = path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : resolve(dir, path);
    if (target === agents) return true;
  }
  return false;
}
