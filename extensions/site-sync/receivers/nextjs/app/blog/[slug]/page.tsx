/**
 * Example page for posts saved by app/api/seomeow/route.ts. Copy to app/blog/[slug]/page.tsx.
 * `post.html` is built by SeoMeow from the post's content tree: escaped text, safe links only.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { notFound } from "next/navigation"

interface Saved {
  publish_mode: "publish" | "draft"
  post: { slug: string; title: string; description: string; html: string; created_at: string; seomeow_url: string; tags: string[] }
}

async function load(slug: string): Promise<Saved | null> {
  if (!/^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(slug)) return null
  const dir = process.env.SEOMEOW_CONTENT_DIR ?? join(process.cwd(), "content", "seomeow")
  return readFile(join(dir, `${slug}.json`), "utf8").then((s) => JSON.parse(s) as Saved).catch(() => null)
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const saved = await load((await params).slug)
  return saved ? { title: saved.post.title, description: saved.post.description } : {}
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const saved = await load((await params).slug)
  if (!saved || saved.publish_mode === "draft") notFound()
  const { post } = saved
  return (
    <article>
      <h1>{post.title}</h1>
      <p>
        {post.created_at.slice(0, 10)} | <a href={post.seomeow_url}>Original on SeoMeow</a>
      </p>
      <div dangerouslySetInnerHTML={{ __html: post.html }} />
    </article>
  )
}
