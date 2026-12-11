"""Builds the Supabase Auth email templates (Authentication > Emails > Templates) from one TSN Kunye layout.
Run: python3 supabase/email-templates/build.py  -> writes one .html per email plus subjects.txt.
Placeholders like {{ .ConfirmationURL }} are Supabase's own and are filled in when the email is sent."""
import pathlib, html

OUT = pathlib.Path(__file__).parent
SITE = 'https://fleet.tsnkunye.co.za'
RED = '#d40000'      # button red, AA contrast with white text
INK = '#1c1c1e'
MUT = '#6e6e73'

def layout(preheader, title, intro_html, button_text, url_var, after_html, note):
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><title>{html.escape(title)}</title></head>
<body style="margin:0;padding:0;background:#f2f2f4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">{html.escape(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f4;">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<tr><td style="background:#141414;padding:26px 32px 22px 32px;border-bottom:4px solid #fe0000;">
<img src="{SITE}/email-logo.png" width="200" alt="TSN Kunye, Bridging the gap" style="display:block;width:200px;max-width:60%;height:auto;border:0;">
<div style="margin-top:14px;color:#ffffff;font-size:13px;letter-spacing:2px;font-weight:600;">FLEET &middot; LIVE LOADS &middot; POD</div>
</td></tr>
<tr><td style="padding:34px 32px 8px 32px;color:{INK};">
<h1 style="margin:0 0 16px 0;font-size:24px;line-height:30px;font-weight:800;color:{INK};">{html.escape(title)}</h1>
{intro_html}
</td></tr>
{'' if not button_text else f'''<tr><td style="padding:12px 32px 8px 32px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:999px;background:{RED};">
<a href="{url_var}" style="display:inline-block;padding:15px 30px;font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">{html.escape(button_text)}</a>
</td></tr></table></td></tr>'''}
<tr><td style="padding:16px 32px 8px 32px;color:{INK};font-size:16px;line-height:24px;">
{after_html}
{'' if not button_text else f'<p style="margin:16px 0 0 0;font-size:13px;line-height:20px;color:{MUT};">Button not working? Copy this link into your browser:<br><a href="{url_var}" style="color:{RED};word-break:break-all;">{url_var}</a></p>'}
<p style="margin:16px 0 0 0;font-size:14px;line-height:21px;color:{MUT};">{note}</p>
</td></tr>
<tr><td style="padding:24px 32px 30px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #e5e5ea;padding-top:18px;font-size:12px;line-height:19px;color:{MUT};">
<strong style="color:{INK};">TSN Kunye Fleet</strong> &middot; loads, live tracking and proof of delivery for South African transporters.<br>
TSN Kunye (Pty) Ltd &middot; South Africa<br>
<a href="{SITE}" style="color:{MUT};">fleet.tsnkunye.co.za</a> &middot; <a href="{SITE}/terms" style="color:{MUT};">Terms</a> &middot; <a href="{SITE}/privacy.html" style="color:{MUT};">Privacy (POPIA)</a> &middot; <a href="mailto:privacy@tsnkunye.co.za" style="color:{MUT};">privacy@tsnkunye.co.za</a><br>
This is an automatic message about your account, sent from an address that is not monitored. Please do not reply.
</td></tr></table>
</td></tr>
</table>
</td></tr></table>
</body></html>
"""

def p(text):
    return f'<p style="margin:0 0 14px 0;font-size:16px;line-height:24px;color:{INK};">{text}</p>'

HI = '{{ if .Data.full_name }}Hi {{ .Data.full_name }},{{ else }}Hi there,{{ end }}'

EMAILS = {
  'confirm-signup': dict(
    subject='Confirm your email to finish registering on TSN Kunye Fleet',
    preheader='One tap to confirm your email, then register your company.',
    title='Confirm your email address',
    intro=p(HI) + p('Thanks for registering{{ if .Data.signup.company }} <strong>{{ .Data.signup.company }}</strong>{{ end }} on TSN Kunye Fleet. Please confirm that <strong>{{ .Email }}</strong> is your email address.'),
    button='Confirm my email', url='{{ .ConfirmationURL }}',
    after=p('<strong>What happens next</strong>') +
      f'<ol style="margin:0 0 6px 20px;padding:0;font-size:16px;line-height:24px;color:{INK};">'
      '<li style="margin-bottom:6px;">The link opens TSN Kunye Fleet. Check your company details and press <strong>Register company</strong>.</li>'
      '<li style="margin-bottom:6px;">We check every new company before it goes live and may phone you to confirm your details.</li>'
      '<li>Once approved, you can add trucks, drivers and customers, and book loads. Transporters get 3 months free with everything switched on.</li></ol>',
    note='This link works once and expires in 1 hour. If you did not register, you can ignore this email and no account will be set up.'),
  'reset-password': dict(
    subject='Reset your TSN Kunye Fleet password',
    preheader='Use this link to choose a new password. It expires in 1 hour.',
    title='Reset your password',
    intro=p('Hi there,') + p('We received a request to reset the password for <strong>{{ .Email }}</strong> on TSN Kunye Fleet. Tap the button to choose a new one.'),
    button='Choose a new password', url='{{ .ConfirmationURL }}',
    after=p('Your password must have at least 8 characters, with a letter and a number.'),
    note='This link works once and expires in 1 hour. If you did not ask for a reset, ignore this email: your password stays the same. If you keep getting these emails, tell us at privacy@tsnkunye.co.za.'),
  'magic-link': dict(
    subject='Your TSN Kunye Fleet sign-in link',
    preheader='Tap to sign in. The link expires in 1 hour.',
    title='Sign in to TSN Kunye Fleet',
    intro=p('Hi there,') + p('Tap the button to sign in as <strong>{{ .Email }}</strong>.'),
    button='Sign in', url='{{ .ConfirmationURL }}',
    after='',
    note='This link works once and expires in 1 hour. If you did not try to sign in, you can ignore this email.'),
  'change-email': dict(
    subject='Confirm your new email address for TSN Kunye Fleet',
    preheader='Confirm the change to your sign-in email.',
    title='Confirm your new email address',
    intro=p('Hi there,') + p('You asked to change your TSN Kunye Fleet sign-in email from <strong>{{ .Email }}</strong> to <strong>{{ .NewEmail }}</strong>. Tap the button to confirm.'),
    button='Confirm new email', url='{{ .ConfirmationURL }}',
    after=p('Until you confirm, keep signing in with your current email.'),
    note='If you did not ask for this change, do not tap the link, and tell us at privacy@tsnkunye.co.za.'),
  'invite': dict(
    subject="You're invited to TSN Kunye Fleet",
    preheader='Accept your invitation and set your password.',
    title="You're invited to TSN Kunye Fleet",
    intro='{{ if .Data.invite }}' + p('Hi {{ if .Data.full_name }}{{ .Data.full_name }}{{ else }}there{{ end }},') +
      p('<strong>{{ .Data.invite.transporter_name }}</strong> moves loads for <strong>{{ .Data.invite.customer_name }}</strong> and uses TSN Kunye Fleet to book, track and prove delivery. They have invited you to a free client account, so you can follow your loads live, see proof of delivery and book trucks.') +
      '{{ else }}' + p('Hi there,') + p('You have been invited to TSN Kunye Fleet, the app for booking, tracking and proving delivery of loads. Tap the button to accept and set your password.') + '{{ end }}',
    button='Accept and fill in your details', url='{{ .ConfirmationURL }}',
    after='{{ if .Data.invite }}' + p('<strong>What happens next</strong>') +
      '<ol style="margin:0 0 16px 20px;padding:0;font-size:16px;line-height:24px;color:#1c1c1e;">'
      '<li style="margin-bottom:6px;">Check your company details, add your VAT number and address if you like, and choose a password.</li>'
      '<li style="margin-bottom:6px;">Your loads with {{ .Data.invite.transporter_name }} appear in your account straight away.</li>'
      '<li>Client accounts are free. You can delete yours at any time under Account.</li></ol>{{ end }}',
    note='This invitation link works once and expires in 1 hour. If it has expired, ask the person who invited you to send it again. If you were not expecting it, you can ignore this email.'),
  'reauthentication': dict(
    subject='Your TSN Kunye Fleet security code',
    preheader='Your one-time security code.',
    title='Your security code',
    intro=p('Hi there,') + p('Enter this code in TSN Kunye Fleet to confirm it is you:') +
      f'<p style="margin:8px 0 18px 0;font-size:34px;letter-spacing:8px;font-weight:800;color:{INK};">{{{{ .Token }}}}</p>',
    button='', url='',
    after='',
    note='The code expires in a few minutes. Never share it with anyone, including people who say they work for TSN Kunye.'),
}

subjects = []
for name, e in EMAILS.items():
    (OUT / f'{name}.html').write_text(layout(e['preheader'], e['title'], e['intro'], e['button'], e['url'], e['after'], e['note']))
    subjects.append(f'{name}: {e["subject"]}')
(OUT / 'subjects.txt').write_text('\n'.join(subjects) + '\n')
print('\n'.join(subjects))
