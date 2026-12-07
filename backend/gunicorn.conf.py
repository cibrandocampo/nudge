# Gunicorn reads ./gunicorn.conf.py from its working directory (/app in the image) on its own, so these
# settings apply whatever command a compose file passes.

# Since 25.1 gunicorn opens a control socket for `gunicornc` under $HOME/.gunicorn. appuser is a system
# user (HOME=/nonexistent) in a read-only container, so it fails with "Control server error: [Errno 30]".
# Nudge does not use gunicornc.
control_socket_disable = True
