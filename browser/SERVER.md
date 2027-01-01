# Stream a Python match

Follow the [Python installation steps](../README.md) and run `python browser_server.py --open` from the repository root. The host serves the built viewer in `browser/dist` and simulates the robots in Python. The browser renders the measured poses and sends control changes. Closing the host ends the session.

For a phone on the same trusted network, run `python browser_server.py --open --lan` and use the link or QR code printed by the host. The link grants access to the session. Keep it private and avoid forwarding the port to the internet. The default listener is local to the computer. Change the port with `--port`. Stop the process with Control-C.

The [public browser edition](https://twerdster.github.io/touchline/) runs entirely on the viewing device and needs no Python host.
