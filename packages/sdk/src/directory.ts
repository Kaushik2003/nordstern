import type { Anchor } from './anchors.js';
import type { ClientContext } from './context.js';
import { AuthError, NetworkMismatchError } from './errors.js';
import { validateBaseUrl } from './http.js';
import { networkFromPassphrase } from './config.js';
import { type AnchorToml, parseStellarToml } from './toml.js';

/** An anchor whose registry entry AND stellar.toml have been fetched and cross-checked. */
export interface ResolvedAnchor {
  anchor: Anchor;
  toml: AnchorToml;
  /** SEP-10 server signing key (valid strkey), if the anchor publishes one. */
  signingKey?: string;
  webAuthEndpoint?: URL;
  /** SEP-45 (contract accounts): endpoint + the web_auth verifier contract the anchor deployed. Absent = SEP-10 only. */
  webAuthForContractsEndpoint?: URL;
  webAuthContractId?: string;
  transferServer?: URL;
}

const TTL_MS = 5 * 60_000;

/**
 * Resolves an anchor id to verified endpoints. Everything is bound to the anchor's home domain:
 * stellar.toml is fetched from it, must declare OUR network, and every endpoint it advertises
 * must be safe (https unless local/opted-in) and on that same host — an anchor cannot point the
 * SDK (and our bearer token) at someone else's server. Cached briefly; failures are not cached.
 */
export class AnchorDirectory {
  readonly #cache = new Map<string, { at: number; value: ResolvedAnchor }>();
  constructor(private readonly ctx: ClientContext, private readonly anchors: { get(id: string, o?: { signal?: AbortSignal }): Promise<Anchor> }) {}

  async resolve(anchorId: string, signal?: AbortSignal): Promise<ResolvedAnchor> {
    const hit = this.#cache.get(anchorId);
    if (hit && this.ctx.now() - hit.at < TTL_MS) return hit.value;

    const { config } = this.ctx;
    // The registry answer is itself network-verified by `anchors.get`.
    const anchor = await this.anchors.get(anchorId, { signal });
    const tomlUrl = new URL(anchor.stellarTomlUrl);
    const toml = parseStellarToml(await this.ctx.httpFor(`${tomlUrl.protocol}//${tomlUrl.host}`).get<string>(tomlUrl.pathname, { as: 'text', signal }));
    if (toml.networkPassphrase !== config.networkPassphrase) {
      throw new NetworkMismatchError(config.network, networkFromPassphrase(toml.networkPassphrase) ?? 'an unknown network', { what: `Anchor "${anchorId}" (stellar.toml)` });
    }
    const own = (name: string, raw: string | undefined): URL | undefined => {
      if (raw === undefined) return undefined;
      let u: URL;
      try { u = new URL(validateBaseUrl(raw, this.ctx.allowInsecureHttp)); } catch (cause) {
        throw new AuthError('anchor_misconfigured', `The anchor's ${name} is not a safe URL`, { cause });
      }
      if (u.host !== anchor.homeDomain) throw new AuthError('anchor_misconfigured', `The anchor's ${name} is not on its own home domain`);
      return u;
    };
    const value: ResolvedAnchor = {
      anchor, toml,
      signingKey: toml.signingKey,
      webAuthEndpoint: own('WEB_AUTH_ENDPOINT', toml.webAuthEndpoint),
      webAuthForContractsEndpoint: own('WEB_AUTH_FOR_CONTRACTS_ENDPOINT', toml.webAuthForContractsEndpoint),
      webAuthContractId: toml.webAuthContractId,
      transferServer: own('TRANSFER_SERVER_SEP0024', toml.transferServerSep24),
    };
    this.#cache.set(anchorId, { at: this.ctx.now(), value });
    return value;
  }

  /** Drop cached resolution (e.g. after the registry or stellar.toml changed). */
  invalidate(anchorId?: string): void { if (anchorId) this.#cache.delete(anchorId); else this.#cache.clear(); }
}
