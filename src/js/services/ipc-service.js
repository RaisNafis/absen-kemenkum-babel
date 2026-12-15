/**
 * Typed IPC Service
 * Menyediakan pemanggilan IPC yang bertipe (typed) dengan validasi kontrak otomatis
 */

import { validateIpcPayload } from './ipc-contract.js';

/**
 * Cek ketersediaan core Tauri IPC di window
 * @returns {boolean}
 */
export function isTauriAvailable() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
}

/**
 * Panggil Tauri command dengan validasi tipe runtime & JSDoc typed contract
 * @template {import('../../types/ipc').IpcCommandName} K
 * @param {K} command
 * @param {import('../../types/ipc').IpcRequest<K>} [payload]
 * @returns {Promise<import('../../types/ipc').IpcResponse<K>>}
 */
export async function invokeIpc(command, payload = /** @type {any} */ ({})) {
  const validation = validateIpcPayload(command, payload);
  if (!validation.valid) {
    console.error(`[IPC Contract Violation] ${command}: ${validation.error}`, payload);
    return /** @type {any} */ ({
      success: false,
      message: 'IPC Contract Violation',
      error: validation.error,
    });
  }

  if (isTauriAvailable()) {
    return await window.__TAURI__.core.invoke(command, payload);
  }

  // Fallback ke server preview HTTP
  try {
    const sessionStr = localStorage.getItem('sedulang_session');
    const session = sessionStr ? JSON.parse(sessionStr) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (session?.session_id) {
      headers['X-Session-ID'] = session.session_id;
    }
    const res = await fetch('/api/invoke', {
      method: 'POST',
      headers,
      body: JSON.stringify({ command, payload, session_id: session?.session_id }),
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn(`[IPC Service] Server API fallback failed for ${command}:`, err);
  }

  return /** @type {any} */ ({
    success: false,
    message: `Gagal memanggil command ${command}`,
    error: 'Backend connection unavailable',
  });
}
