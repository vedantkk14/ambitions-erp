from django.urls import path

from . import views

app_name = "accounts"
urlpatterns = [
    path("csrf/", views.CSRFView.as_view(), name="csrf"),
    path("login/", views.LoginView.as_view(), name="login"),
    path("mfa/verify/", views.MFAVerifyView.as_view(), name="mfa-verify"),
    path("mfa/setup/start/", views.MFAStartView.as_view(), name="mfa-start"),
    path("mfa/setup/confirm/", views.MFAConfirmView.as_view(), name="mfa-confirm"),
    path("mfa/backup-codes/regenerate/", views.BackupCodesView.as_view(), name="backup-codes"),
    path("refresh/", views.RefreshView.as_view(), name="refresh"),
    path("logout/", views.LogoutView.as_view(), name="logout"),
    path("logout-all/", views.LogoutAllView.as_view(), name="logout-all"),
    path("me/", views.MeView.as_view(), name="me"),
    path("password/change/", views.PasswordChangeView.as_view(), name="password-change"),
    path("password/reset/request/", views.ResetRequestView.as_view(), name="reset-request"),
    path("password/reset/confirm/", views.ResetConfirmView.as_view(), name="reset-confirm"),
    path("sessions/", views.SessionsView.as_view(), name="sessions"),
    path("sessions/<uuid:id>/", views.SessionRevokeView.as_view(), name="session-revoke"),
    path("invitations/", views.InvitationView.as_view(), name="invite"),
    path("invitations/accept/", views.AcceptInvitationView.as_view(), name="invite-accept"),
]
