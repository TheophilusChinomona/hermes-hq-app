"""The nine-profile demo dataset for LiveDemoGatewayTests, served by the pinned offline gateway."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("offline", Path("scripts/fixtures/offline-gateway.py"))
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)

# Deliberately keep roster order, chat IDs and last-activity order distinct.
gateway.BOT_SEED = [
    ("default", "Hermes", "Daily summary", True),
    ("inbox", "Inbox", "Letters", False),
    ("deploys", "Deploys", "Releases", True),
    ("research", "Research", "Reading", True),
    ("finance", "Finance", "Budgets", False),
    ("garden", "Garden", "Plants", False),
    ("writing", "Writing", "Drafts", False),
    ("travel", "Travel", "Trips", False),
    ("home", "Home", "Repairs", False),
]
chat_id, seed, roster, session_row = gateway.bot_chat_id, gateway.seed, gateway.roster, gateway.session_row


def demo_id(profile):
    return "20261001_093800_aa000003" if profile == "deploys" else chat_id(profile)


def demo_seed(bots, sessions):
    seed(bots, sessions)
    day = int(gateway.now() // 86400 - 1) * 86400
    for profile, minutes in (("default", 9), ("deploys", 9 * 60 + 37), ("research", 9 * 60 + 11)):
        chat = gateway.SESSIONS[demo_id(profile)]
        chat["last_active"] = day + minutes * 60
        chat["started_at"] = chat["last_active"] - 60
        for index, message in enumerate(chat["messages"]):
            message["timestamp"] = chat["last_active"] - 5 * (len(chat["messages"]) - index)


def demo_roster(include_sessions=True):
    result = roster(include_sessions)
    for profile in result["profiles"]:
        section = "Home" if profile["name"] in ("garden", "home", "travel") else "Work"
        profile["ui_meta"]["hermes-bots"].update(sectionId="sec-" + section.lower(), sectionName=section)
    return result


def demo_session(sid):
    return dict(session_row(sid), pinned=sid == "s-003")


gateway.bot_chat_id = demo_id
gateway.seed = demo_seed
gateway.roster = demo_roster
gateway.session_row = demo_session
gateway.main()
