from datetime import timedelta

IDLE_TIMEOUT = timedelta(minutes=30)
LOCKOUT_THRESHOLD = 5
LOCKOUT_DURATION = 15 * 60
MFA_TOKEN_TTL = 5 * 60
RESET_TOKEN_TTL = timedelta(minutes=30)
INVITE_TTL = timedelta(hours=72)
BACKUP_CODE_COUNT = 10
