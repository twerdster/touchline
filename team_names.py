"""Match labels. The numeric side and direction never change with jersey colors."""

TEAMS = ("Red", "Blue")


def team_index(player):
    """Read numeric IDs, current plan names, and pre-red archived plans."""
    if type(player) is int and player in (0, 1):
        return player
    if player == "Orange":
        return 0
    return TEAMS.index(player)
