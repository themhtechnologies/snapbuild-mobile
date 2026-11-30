/** Sign in through the phone's own browser. The app's own sign-in navigation is caught for you; call signIn() only to start it yourself. */
export interface NativeAuthPlugin {
  /** Opens the system browser sign-in. Resolves when the person is signed in, rejects ("cancelled" if they closed it). `returnTo` is a path on this app. */
  signIn(options?: { returnTo?: string }): Promise<void>;
  addListener(event: "signInStarted" | "signedIn" | "signInCancelled", cb: () => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: "signInFailed", cb: (e: { message: string }) => void): Promise<{ remove(): Promise<void> }>;
}
