---
name: MCP tools must use StructuredTool, not Tool
description: When building LangChain tools from MCP JSON schemas, always use StructuredTool — Tool breaks with multi-arg calls
type: feedback
---

Use `StructuredTool.from_function()` (not `Tool`) when wrapping MCP tool definitions into LangChain tools.

**Why:** `langchain_core.tools.Tool` is a single-input tool — it only accepts one string argument. MCP tools like `brave_web_search` have multi-parameter schemas (e.g. `query`, `count`, `offset`). When the LLM calls such a tool with multiple args, `Tool` throws:
```
ToolException: Too many arguments to single-input tool brave_web_search.
Consider using StructuredTool instead. Args: ['usa vs iran war news', 5.0, None]
```

**How to apply:**
- Always use `StructuredTool.from_function(name=..., description=..., coroutine=async_fn, args_schema=PydanticModel)` when the tool has a structured `inputSchema` with multiple fields.
- Pass the async handler via `coroutine=` (not `func=`) so LangGraph's ToolNode can await it natively — passing a sync func that returns a coroutine does NOT work.
- Type optional fields as `Optional[X]` with `default=None` in the Pydantic model, not bare `X`.
- The `args_schema` Pydantic model should be built dynamically from the MCP tool's `inputSchema.properties`.
