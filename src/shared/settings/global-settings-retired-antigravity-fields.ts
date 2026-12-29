export type RetiredAntigravitySettingsFields = {
  /** No longer read: Orca's Antigravity ACP server is retired. Kept so older clients' updates of
   *  this host-owned key are still accepted. */
  antigravityServerAutoUpdateEnabled?: boolean
  /** No longer read: Google-account chats always use agy's own login. Kept so older clients'
   *  updates of this host-owned key are still accepted. */
  antigravityGoogleSignIn?: 'auto' | 'agy' | 'orca'
}
