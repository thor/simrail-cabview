#MISE description="Same as live, with the relay also on the LAN (trusted network only: no authentication)"
#MISE depends=["install"]
& tools/live.ps1 -Lan @args
