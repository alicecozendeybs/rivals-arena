const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto')

const lifetimeMinutes = 20
const tokenPattern = /^([1-9]\d{0,9})\.(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/

function sign(secret, user, claims) {
  return createHmac('sha256', secret)
    .update('rivals-password-reset\0' + claims + '\0' + user.email + '\0' + user.senha_hash)
    .digest()
}

function createResetToken(secret, user, now = Date.now()) {
  const expiry = now + lifetimeMinutes * 60_000
  const claims = [user.id_usuario, expiry, randomBytes(16).toString('hex')].join('.')
  return claims + '.' + sign(secret, user, claims).toString('hex')
}

function parseResetToken(value) {
  const match = typeof value === 'string' && tokenPattern.exec(value)
  if (!match) return null
  const [, id, expiry, nonce, signature] = match
  return { id: Number(id), expiry: Number(expiry), claims: [id, expiry, nonce].join('.'), signature }
}

function verifyResetToken(secret, user, token) {
  return token.expiry > Date.now() && timingSafeEqual(sign(secret, user, token.claims), Buffer.from(token.signature, 'hex'))
}

function passwordResetConfig(env = process.env) {
  const key = env.BREVO_API_KEY
  const secret = env.PASSWORD_RESET_SECRET
  if (!key || !secret) return null

  const origin = env.APP_ORIGIN || env.RENDER_EXTERNAL_URL || 'http://localhost:' + (env.PORT || 3000)
  if (secret.length < 32 || !URL.canParse(origin)) {
    console.warn('Confira PASSWORD_RESET_SECRET e a origem pública para habilitar a recuperação de senha.')
    return null
  }
  const base = new URL(origin)
  if (base.protocol !== 'https:' && (base.protocol !== 'http:' || env.COOKIE_SECURE === 'true' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) {
    console.warn('A recuperação de senha em produção precisa de uma origem HTTPS.')
    return null
  }

  const from = env.BREVO_FROM_EMAIL || 'contato.rivalsarena.nekomancia@gmail.com'
  return {
    secret,
    async deliver(email, token) {
      const link = new URL('/esqueci-a-senha', base)
      link.hash = new URLSearchParams({ token }).toString()
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': key },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          sender: { name: 'Rivals Arena', email: from },
          to: [{ email }],
          subject: 'Redefinição de senha do Rivals Arena',
          textContent: [
            'Abra o link abaixo para escolher uma nova senha para sua conta.',
            link.href,
            'O link expira em ' + lifetimeMinutes + ' minutos.',
            'Se você não solicitou a redefinição, ignore esta mensagem.'
          ].join('\n\n')
        })
      })
      await response.body?.cancel()
      if (!response.ok) throw new Error('Brevo respondeu com status ' + response.status + '.')
    }
  }
}

module.exports = { createResetToken, parseResetToken, verifyResetToken, passwordResetConfig }
