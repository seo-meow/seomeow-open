# @seomeow/mcp

MCP server for SeoMeow (stdio). Lets Claude, Cursor and other agents read any SeoMeow channel's public blog, browse the extension catalog, explain how to set an extension up for a channel and check its settings, validate manifests, scaffold an extension project and get embed snippets. No API key needed.

```bash
claude mcp add seomeow -- npx -y @seomeow/mcp
```

Tools: `get_channel`, `list_posts`, `get_post`, `search_posts`, `list_tags`, `list_extensions`, `get_extension`, `get_extension_setup`, `draft_extension_settings`, `validate_manifest`, `scaffold_extension`, `embed_snippet`.

Beta, off by default: with `SEOMEOW_MCP_AVATAR=1` in the server's environment it also offers the avatar extension's tools - `avatar_find_posts` (the channel's posts that best answer a question, with their text and URLs; your chat's model writes the answer from them) and `avatar_channel_report` (tags and recurring words, tone counters, posts by month, themes that rose or went quiet, post ideas, computed from the posts). `claude mcp add seomeow -e SEOMEOW_MCP_AVATAR=1 -- npx -y @seomeow/mcp`. Details: [docs/extensions/avatar.md](https://github.com/seo-meow/seomeow-open/blob/main/docs/extensions/avatar.md).

Setup for Claude Code, Claude Desktop and Cursor: [docs/mcp.md](https://github.com/seo-meow/seomeow-open/blob/main/docs/mcp.md).

Security: channel tools only request `https://<channel>.seomeow.com` (redirects included); a blog on its own domain needs its host in `SEOMEOW_MCP_ALLOWED_HOSTS` (comma-separated, exact match). `scaffold_extension` refuses hidden directories and `node_modules`.

License: Apache-2.0.
