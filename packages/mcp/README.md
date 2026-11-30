# @seomeow/mcp

MCP server for SeoMeow (stdio). Lets Claude, Cursor and other agents read any SeoMeow channel's public blog, browse the extension catalog, validate manifests, scaffold an extension project and get embed snippets. No API key needed.

```bash
claude mcp add seomeow -- npx -y @seomeow/mcp
```

Tools: `get_channel`, `list_posts`, `get_post`, `search_posts`, `list_tags`, `list_extensions`, `get_extension`, `validate_manifest`, `scaffold_extension`, `embed_snippet`.

Setup for Claude Code, Claude Desktop and Cursor: [docs/mcp.md](https://github.com/seo-meow/seomeow-open/blob/main/docs/mcp.md).

License: Apache-2.0.
