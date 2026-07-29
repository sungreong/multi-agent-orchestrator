from app.models.agent import Agent


def agent_identity_snapshot(agent: Agent) -> dict:
    return {
        "name": agent.name,
        "short_description": agent.short_description,
        "long_description": agent.long_description,
    }
