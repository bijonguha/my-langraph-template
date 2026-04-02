import logging
from langchain_core.messages import BaseMessage, HumanMessage
from langgraph.graph import StateGraph, START, END
from langgraph.prebuilt import ToolNode
from langgraph.checkpoint.memory import MemorySaver
from src.services.llm_ops import get_active_llm
from src.services.chat_agent.state import MessagesState
from src.services.chat_agent import tools as tools_module
from src.constants import Constants

logger = logging.getLogger(__name__)

# Global agent graph (compiled once)
_agent_graph = None


def _chatbot_node(state: MessagesState) -> dict:
    """Main chatbot reasoning node."""
    llm = get_active_llm()

    # Use pre-loaded tools
    available_tools = tools_module.get_tools()
    if available_tools:
        logger.debug(f"Binding {len(available_tools)} tools to LLM")
        llm_with_tools = llm.bind_tools(available_tools)
    else:
        llm_with_tools = llm

    response = llm_with_tools.invoke(state["messages"])
    return {"messages": [response]}


def _build_agent_graph():
    """Build and compile the agent graph."""
    global _agent_graph

    if _agent_graph is not None:
        logger.debug("Returning cached agent graph")
        return _agent_graph

    logger.info("🔨 Building agent graph...")

    graph_builder = StateGraph(MessagesState)

    # Add nodes
    graph_builder.add_node("chatbot", _chatbot_node)

    available_tools = tools_module.get_tools()
    if available_tools:
        logger.info(f"✓ Adding ToolNode with {len(available_tools)} tools")
        graph_builder.add_node("tools", ToolNode(available_tools))
    else:
        logger.debug("No tools available")

    # Add edges
    graph_builder.add_edge(START, "chatbot")

    if available_tools:
        graph_builder.add_conditional_edges(
            "chatbot",
            lambda state: "tools" if state["messages"][-1].tool_calls else "end",
            {
                "tools": "tools",
                "end": END,
            },
        )
        graph_builder.add_edge("tools", "chatbot")
    else:
        logger.debug("No tools - routing directly to END")
        graph_builder.add_edge("chatbot", END)

    # Compile with memory checkpointer
    memory = MemorySaver()
    _agent_graph = graph_builder.compile(checkpointer=memory)
    logger.info("✓ Agent graph compiled successfully")

    return _agent_graph


async def run_chat_agent(message: str, thread_id: str) -> str:
    """Run the chat agent with a message and thread ID."""
    try:
        graph = _build_agent_graph()

        logger.debug(f"Running chat agent - thread_id: {thread_id[:8]}..., message: {message[:50]}...")

        input_state = {
            "messages": [HumanMessage(content=message)],
        }

        config = {"configurable": {"thread_id": thread_id}}

        output = await graph.ainvoke(input_state, config=config)

        # Extract the last message content
        last_message = output["messages"][-1]
        if hasattr(last_message, "content"):
            logger.debug(f"Agent response: {str(last_message.content)[:50]}...")
            return last_message.content
        return str(last_message)
    except Exception as e:
        logger.error(f"Error in run_chat_agent: {type(e).__name__}: {str(e)}", exc_info=True)
        raise


def get_agent_graph():
    """Get the compiled agent graph."""
    return _build_agent_graph()
