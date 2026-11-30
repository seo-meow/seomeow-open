import type { ContentNode } from "./types.js"

const BLOCK_TYPES = new Set(["Paragraph", "Heading", "Blockquote", "Pre", "Block"])

/** Plain text of a post content tree: blocks separated by blank lines. */
export function contentToText(node: ContentNode | null | undefined): string {
  if (!node) return ""
  const parts: string[] = []
  const walk = (n: ContentNode): string => {
    if (typeof n.text === "string") return n.text
    return (n.content ?? []).map(walk).join("")
  }
  const top = node.content ?? [node]
  for (const child of top) {
    const text = BLOCK_TYPES.has(child.type) || child.content ? walk(child) : (child.text ?? "")
    if (text.trim()) parts.push(text.trim())
  }
  return parts.join("\n\n")
}
