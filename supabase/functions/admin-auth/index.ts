// Spofy Phase 6 – Secure Username + 4-Digit NIP Admin Auth Edge Function (`admin-auth`)
// Uses Web Crypto PBKDF2-SHA256 (120,000 iterations + random 16-byte salt),
// server-enforced progressive lockout (5 failed attempts -> 15m, 30m, 60m, 120m),
// random 256-bit session tokens (stored as SHA-256 hashes), owner-only admin management,
// and owner-only bootstrap requiring server secret `ADMIN_BOOTSTRAP_SECRET`.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-bootstrap-secret'
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATIONS_MIN = [15, 30, 60, 120];
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours max server TTL
const PBKDF2_ITERATIONS = 120000;

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' }
  });
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(new Uint8Array(digest));
}

async function hashNip(nip: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(nip), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(bits))}`;
}

async function verifyNip(nip: string, stored: string): Promise<boolean> {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10);
  const salt = fromHex(parts[2]);
  const expectedHex = parts[3];
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(nip), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return timingSafeEqual(toHex(new Uint8Array(bits)), expectedHex);
}

function isValidNip(nip: unknown): nip is string {
  return typeof nip === 'string' && /^\d{4}$/.test(nip);
}

function isValidUsername(u: unknown): u is string {
  return typeof u === 'string' && /^[a-zA-Z0-9_.\- ]{2,32}$/.test(u.trim());
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return jsonRes({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return jsonRes({ error: 'Server not configured' }, 500);

  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch (_) {
    return jsonRes({ error: 'Solicitud inválida' }, 400);
  }

  const action = String(body.action || '');

  // ==================== 1. OWNER-ONLY INITIAL BOOTSTRAP (OUTSIDE PUBLIC APP) ====================
  if (action === 'bootstrap_owner') {
    const expectedSecret = Deno.env.get('ADMIN_BOOTSTRAP_SECRET');
    const providedSecret = req.headers.get('x-bootstrap-secret') || '';
    if (!expectedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
      return jsonRes({ error: 'No autorizado para configuración inicial.' }, 403);
    }

    const { data: existingOwners } = await sb.from('spofy_admins').select('id').eq('role', 'owner').limit(1);
    if (existingOwners && existingOwners.length > 0) {
      return jsonRes({ error: 'El administrador principal ya fue configurado.' }, 409);
    }

    const username = String(body.username || 'Jaasiel').trim();
    const nip = body.nip;
    if (!isValidUsername(username) || !isValidNip(nip)) {
      return jsonRes({ error: 'Usuario inválido o NIP debe ser exactamente de 4 dígitos numéricos.' }, 400);
    }

    const nipHash = await hashNip(nip);
    const { data: created, error } = await sb
      .from('spofy_admins')
      .insert({
        username,
        username_lower: username.toLowerCase(),
        nip_hash: nipHash,
        role: 'owner',
        is_active: true
      })
      .select('id, username, role, created_at')
      .single();

    if (error) return jsonRes({ error: error.message }, 500);
    return jsonRes({ ok: true, owner: created });
  }

  // ==================== 2. LOGIN WITH USERNAME + 4-DIGIT NIP ====================
  if (action === 'login') {
    const username = String(body.username || '').trim();
    const nip = body.nip;
    if (!username || !isValidNip(nip)) {
      return jsonRes({ error: 'Ingresa tu usuario y un NIP de 4 dígitos.' }, 400);
    }

    const { data: admin } = await sb
      .from('spofy_admins')
      .select('*')
      .eq('username_lower', username.toLowerCase())
      .maybeSingle();

    if (!admin || !admin.is_active) {
      return jsonRes({ error: 'Usuario o NIP incorrectos.' }, 401);
    }

    if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
      const remMins = Math.max(1, Math.ceil((new Date(admin.locked_until).getTime() - Date.now()) / 60000));
      return jsonRes({ error: `Cuenta bloqueada temporalmente. Intenta en ${remMins} min.`, lockedUntil: admin.locked_until }, 429);
    }

    const valid = await verifyNip(nip, admin.nip_hash);
    if (!valid) {
      const nextFails = (admin.failed_attempts || 0) + 1;
      if (nextFails >= MAX_FAILED_ATTEMPTS) {
        const nextLevel = Math.min(LOCK_DURATIONS_MIN.length - 1, admin.lock_level || 0);
        const lockMins = LOCK_DURATIONS_MIN[nextLevel];
        const lockedUntil = new Date(Date.now() + lockMins * 60000).toISOString();
        await sb
          .from('spofy_admins')
          .update({ failed_attempts: 0, lock_level: nextLevel + 1, locked_until: lockedUntil, updated_at: new Date().toISOString() })
          .eq('id', admin.id);
        return jsonRes({ error: `Demasiados intentos fallidos. Bloqueado durante ${lockMins} minutos.`, lockedUntil }, 429);
      }

      await sb
        .from('spofy_admins')
        .update({ failed_attempts: nextFails, updated_at: new Date().toISOString() })
        .eq('id', admin.id);
      return jsonRes({ error: `Usuario o NIP incorrectos. Te quedan ${MAX_FAILED_ATTEMPTS - nextFails} intentos.` }, 401);
    }

    // Success: reset failure counters & issue cryptographically random session token
    const rawToken = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    await sb
      .from('spofy_admins')
      .update({ failed_attempts: 0, lock_level: 0, locked_until: null, last_login_at: new Date().toISOString() })
      .eq('id', admin.id);

    await sb.from('spofy_admin_sessions').insert({ token_hash: tokenHash, admin_id: admin.id, expires_at: expiresAt });

    return jsonRes({
      ok: true,
      token: rawToken,
      expiresAt,
      admin: {
        id: admin.id,
        username: admin.username,
        role: admin.role,
        permissions: admin.permissions
      }
    });
  }

  // ==================== AUTHENTICATED SESSION HELPER ====================
  const authHeader = req.headers.get('Authorization') || '';
  const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!rawToken) return jsonRes({ error: 'Sesión administrativa requerida.' }, 401);

  const tokenHash = await sha256Hex(rawToken);
  const { data: sess } = await sb
    .from('spofy_admin_sessions')
    .select('token_hash, admin_id, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!sess || sess.revoked_at || new Date(sess.expires_at).getTime() <= Date.now()) {
    return jsonRes({ error: 'Sesión inválida o expirada.' }, 401);
  }

  const { data: actor } = await sb
    .from('spofy_admins')
    .select('id, username, role, permissions, is_active')
    .eq('id', sess.admin_id)
    .maybeSingle();

  if (!actor || !actor.is_active) return jsonRes({ error: 'Cuenta administrativa desactivada.' }, 403);

  if (action === 'verify') {
    return jsonRes({ ok: true, admin: actor, expiresAt: sess.expires_at });
  }

  if (action === 'logout') {
    await sb.from('spofy_admin_sessions').update({ revoked_at: new Date().toISOString() }).eq('token_hash', tokenHash);
    return jsonRes({ ok: true });
  }

  // ==================== OWNER-ONLY ADMIN MANAGEMENT ACTIONS ====================
  if (actor.role !== 'owner') {
    return jsonRes({ error: 'Solo el administrador principal puede gestionar administradores.' }, 403);
  }

  if (action === 'list_admins') {
    const { data: list } = await sb
      .from('spofy_admins')
      .select('id, username, role, permissions, is_active, last_login_at, locked_until, created_at')
      .order('created_at', { ascending: true });
    return jsonRes({ ok: true, admins: list || [] });
  }

  if (action === 'create_admin') {
    const username = String(body.username || '').trim();
    const nip = body.nip;
    if (!isValidUsername(username) || !isValidNip(nip)) {
      return jsonRes({ error: 'Usuario inválido o NIP debe ser de 4 dígitos numéricos.' }, 400);
    }
    const nipHash = await hashNip(nip);
    const permissions = typeof body.permissions === 'object' && body.permissions
      ? body.permissions
      : { upload: true, sync: true, manage_catalog: true, backups: false, diagnostics: true };

    const { data: created, error } = await sb
      .from('spofy_admins')
      .insert({
        username,
        username_lower: username.toLowerCase(),
        nip_hash: nipHash,
        role: 'editor', // Secondary admins are always 'editor'; never overwrite owner
        permissions,
        is_active: true
      })
      .select('id, username, role, permissions, is_active, created_at')
      .single();

    if (error) return jsonRes({ error: 'Ese nombre de usuario ya existe o es inválido.' }, 409);
    return jsonRes({ ok: true, admin: created });
  }

  if (action === 'reset_nip') {
    const targetId = String(body.targetId || '');
    const newNip = body.nip;
    if (!targetId || !isValidNip(newNip)) return jsonRes({ error: 'El nuevo NIP debe ser de 4 dígitos.' }, 400);
    const nipHash = await hashNip(newNip);
    await sb
      .from('spofy_admins')
      .update({ nip_hash: nipHash, failed_attempts: 0, lock_level: 0, locked_until: null, updated_at: new Date().toISOString() })
      .eq('id', targetId);
    // Revoke existing sessions of target when NIP changes
    await sb.from('spofy_admin_sessions').update({ revoked_at: new Date().toISOString() }).eq('admin_id', targetId).neq('token_hash', tokenHash);
    return jsonRes({ ok: true });
  }

  if (action === 'update_admin') {
    const targetId = String(body.targetId || '');
    const { data: target } = await sb.from('spofy_admins').select('id, role').eq('id', targetId).maybeSingle();
    if (!target) return jsonRes({ error: 'Administrador no encontrado.' }, 404);
    if (target.role === 'owner') return jsonRes({ error: 'El administrador principal no puede desactivarse ni perder permisos.' }, 403);

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
    if (typeof body.permissions === 'object' && body.permissions) patch.permissions = body.permissions;
    await sb.from('spofy_admins').update(patch).eq('id', targetId);
    if (body.is_active === false) {
      await sb.from('spofy_admin_sessions').update({ revoked_at: new Date().toISOString() }).eq('admin_id', targetId);
    }
    return jsonRes({ ok: true });
  }

  if (action === 'delete_admin') {
    const targetId = String(body.targetId || '');
    const { data: target } = await sb.from('spofy_admins').select('id, role').eq('id', targetId).maybeSingle();
    if (!target) return jsonRes({ error: 'Administrador no encontrado.' }, 404);
    if (target.role === 'owner') return jsonRes({ error: 'No se puede eliminar al administrador principal.' }, 403);
    await sb.from('spofy_admins').delete().eq('id', targetId);
    return jsonRes({ ok: true });
  }

  return jsonRes({ error: 'Acción no reconocida.' }, 400);
});
