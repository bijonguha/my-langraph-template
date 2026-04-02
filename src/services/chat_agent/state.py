from typing import Annotated
from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages
from typing_extensions import TypedDict


class MessagesState(TypedDict):
    """State for the chat agent."""
    messages: Annotated[list[BaseMessage], add_messages]
