from app.models.agent import Agent


def agent_identity_snapshot(agent: Agent) -> dict:
    return {
        "name": agent.name,
        "short_description": agent.short_description,
        "long_description": agent.long_description,
    }

def release_identity(version) -> dict:
    """Use the reviewed identity even when a newer draft renames its parent."""
    identity = (version.runtime_config_json or {}).get("agent_identity")
    if isinstance(identity, dict) and identity.get("name"):
        return {key: str(identity.get(key) or "") for key in ("name", "short_description", "long_description")}
    return agent_identity_snapshot(version.agent)
