// Getting from nothing to signed in: choose how Orchard runs, start it (or
// connect to one), then sign in to Apple — with the 2FA code step.
//
// One state machine behind two screens: the Apple Music Home tab shows it as
// full-page cards (`SetupView`) until the session is ready, and the settings
// page embeds just the sign-in form (`SignInForm`).
//
// Inputs are controlled: every keystroke updates the state here and redraws.
// Each field has a `key`, so it keeps its text and focus when something above
// it comes or goes.

import { Button, ChoiceCard, Column, Loader, LogBox, Row, SetupShell, Spacer, StatusLine, Text, TextField } from '@evolvedmesh/elbert-plugin-sdk';
import { connectRemote, onConnectionChange, refreshStatus, settings, status, useManaged, watchStatus } from '../connection';
import { orchard } from '../orchard/client';
import { managed, type Phase } from '../orchard/managed';
import { errorText } from './common';

type Stage = 'credentials' | 'code';

/** The sign-in form's own state. */
export class SignIn {
  stage: Stage = 'credentials';
  busy = false;
  error: string | null = null;
  appleId = '';
  password = '';
  code = '';
  /** Kept for "Send new code", which signs in again. */
  retained: string | null = null;
  secondsLeft = 0;
  private timer: number | null = null;

  constructor(private readonly changed: () => void) {}

  dispose() {
    if (this.timer != null) clearInterval(this.timer);
    this.timer = null;
  }

  /** The server moved to awaiting_2fa on its own (another device, a resumed session). */
  sync(serverState: string, serverError?: string) {
    if (serverState === 'awaiting_2fa' && this.stage !== 'code') this.toCode();
    if (serverState === 'failed' && serverError && !this.error && !this.busy) this.error = serverError;
  }

  private toCode() {
    this.stage = 'code';
    this.startCountdown();
  }

  private startCountdown() {
    this.secondsLeft = 60;
    if (this.timer != null) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.secondsLeft > 0) {
        this.secondsLeft--;
        this.changed();
      }
      if (this.secondsLeft <= 0 && this.timer != null) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }, 1000);
  }

  setAppleId(value: string) {
    this.appleId = value;
    this.changed();
  }

  setPassword(value: string) {
    this.password = value;
    this.changed();
  }

  setCode(value: string) {
    this.code = value;
    this.changed();
  }

  async submitCredentials() {
    const id = this.appleId.trim();
    if (!id || !this.password) return this.fail('Enter your Apple ID and password.');
    if (id.includes(':')) return this.fail('An Apple ID cannot contain a colon.');
    await this.login(id, this.password);
  }

  private fail(message: string) {
    this.error = message;
    this.changed();
  }

  private async login(id: string, pw: string) {
    this.busy = true;
    this.error = null;
    this.changed();
    try {
      const s = await orchard.login(id, pw);
      if (s.state === 'ready') {
        await refreshStatus();
      } else if (s.state === 'awaiting_2fa') {
        this.retained = pw;
        this.toCode();
      } else {
        this.error = s.error ?? 'Apple rejected those credentials.';
      }
    } catch (e) {
      this.error = errorText(e);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  async submitCode() {
    const value = this.code.trim();
    if (!value) return this.fail('Enter the code Apple sent you.');
    this.busy = true;
    this.error = null;
    this.changed();
    try {
      const s = await orchard.submit2FA(value);
      if (s.state === 'ready') await refreshStatus();
      else if (s.state === 'awaiting_2fa') this.error = 'That code was not accepted. Try again.';
      else this.error = s.error ?? 'That code was not accepted.';
    } catch (e) {
      this.error = errorText(e);
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  async resend() {
    this.code = '';
    if (this.retained == null) {
      this.stage = 'credentials';
      this.changed();
      return;
    }
    await this.login(this.appleId.trim(), this.retained);
    this.startCountdown();
  }
}

/** One full-page step of the flow, as `SetupView` draws it. */
interface Step {
  step: 'busy' | 'choose' | 'remote' | 'error' | 'signin';
  icon: string;
  title: string;
  message?: string;
  retryLabel?: string;
  retry?: 'restart' | 'status';
  canViewLogs?: boolean;
}

const busy = (icon: string, title: string, message?: string): Step => ({ step: 'busy', icon, title, message });
const failure = (title: string, message: string, retry?: Step['retry'], retryLabel = 'Try again', icon = 'circle-alert'): Step => ({
  step: 'error',
  icon,
  title,
  message,
  retry,
  retryLabel,
});

function managedStep(phase: Phase): Step {
  switch (phase) {
    case 'idle':
    case 'downloading':
      return busy('download', 'Getting Apple Music ready', managed.message ?? 'Downloading what Apple Music needs. This happens once.');
    case 'extracting':
      return busy('package-open', 'Preparing Orchard…');
    case 'migrating':
      return busy('package-open', 'Moving your Apple Music setup', managed.message ?? 'Bringing your existing sign-in over. You stay signed in.');
    case 'starting':
      return busy('rocket', 'Starting Orchard…', managed.message ?? undefined);
    case 'stopped':
      return failure('Orchard is stopped', 'Start the local server again to keep using Apple Music.', 'restart', 'Start Orchard', 'circle-pause');
    case 'error':
      return { ...failure("Orchard didn't start", managed.message ?? 'Something went wrong starting Orchard.', 'restart'), canViewLogs: true };
    case 'unsupported':
      return failure('Not available here', "Elbert can't run the Apple Music server on this system yet. Connect to a remote Orchard server instead.");
    case 'healthy':
      return busy('plug-zap', 'Connecting to Orchard…');
  }
}

/** The whole flow for one page. */
export class SetupFlow {
  readonly signIn: SignIn;
  showRemote = false;
  remoteUrl = '';
  remoteKey = '';
  remoteBusy = false;
  remoteError: string | null = null;
  chooseBusy = false;
  logs: string | null = null;
  canHost = false;
  private releaseStatus: () => void;
  private releaseConn: () => void;

  constructor(private readonly changed: () => void) {
    this.signIn = new SignIn(changed);
    this.releaseStatus = watchStatus();
    this.releaseConn = onConnectionChange(changed);
    void managed.isSupported().then((v) => {
      this.canHost = v;
      changed();
    });
  }

  dispose() {
    this.signIn.dispose();
    this.releaseStatus();
    this.releaseConn();
  }

  /** Whether the section can show its content rather than this flow. */
  get ready() {
    if (!settings.orchardEnabled) return false;
    if (settings.orchardManaged && this.canHost && managed.phase !== 'healthy') return false;
    return orchard.isConfigured && status?.state === 'ready';
  }

  step(): Step {
    if (!settings.orchardEnabled) {
      return this.canHost && !this.showRemote
        ? {
            step: 'choose',
            icon: 'music-4',
            title: 'Set up Apple Music',
            message: 'Elbert plays your Apple Music subscription through Orchard, a small local server that signs in as you.',
          }
        : { step: 'remote', icon: 'globe', title: 'Connect to Orchard', message: 'Enter the address and access key for your Orchard server.' };
    }
    if (settings.orchardManaged && this.canHost && managed.phase !== 'healthy') return managedStep(managed.phase);

    const s = status;
    if (!s) return busy('plug-zap', 'Connecting to Orchard…');
    switch (s.wrapper.state) {
      case 'installing':
        return busy('download', 'Installing the Apple Music component', 'About 50 MB, one time only. Hang tight.');
      case 'failed':
        return failure('Apple Music component failed to install', s.wrapper.error ?? "Check the machine's internet connection and try again.", 'status');
      case 'unsupported':
        return failure('Unsupported processor', "This machine's CPU isn't supported by Apple Music's decryption component (it needs 64-bit Intel/AMD or ARM).");
    }
    if (s.state === 'failed' && !orchard.isConfigured) return failure("Can't reach Orchard", s.error ?? 'No answer from the server.', 'status');
    if (s.state === 'unconfigured' && s.wrapper.state === 'absent') return busy('loader-circle', 'Finishing setup…');
    if (s.state === 'ready') return busy('circle-check', 'Signed in — loading your library…');
    this.signIn.sync(s.state, s.state === 'failed' ? s.error : undefined);
    const onCode = s.state === 'awaiting_2fa' || this.signIn.stage === 'code';
    return {
      step: 'signin',
      icon: onCode ? 'shield-check' : 'user-round',
      title: onCode ? 'Enter the verification code' : 'Sign in to Apple Music',
      message: onCode
        ? 'Apple sent a code to your trusted devices.'
        : 'Use the Apple ID with your Apple Music subscription. Your password is safe and never stored by elbert or orchard.',
    };
  }

  setUrl(value: string) {
    this.remoteUrl = value;
    this.changed();
  }

  setKey(value: string) {
    this.remoteKey = value;
    this.changed();
  }

  /** "Run it for me". */
  async chooseLocal() {
    this.chooseBusy = true;
    this.changed();
    try {
      settings.orchardEnabled = true;
      await elbert.storage.set('orchardEnabled', true);
      await useManaged();
    } finally {
      this.chooseBusy = false;
      this.changed();
    }
  }

  chooseRemote(remote: boolean) {
    this.showRemote = remote;
    this.changed();
  }

  async connect() {
    const url = this.remoteUrl.trim();
    const key = this.remoteKey.trim();
    if (!url || !key) {
      this.remoteError = 'Enter the server URL and API key.';
      return this.changed();
    }
    this.remoteBusy = true;
    this.remoteError = null;
    this.changed();
    try {
      await connectRemote(url, key);
    } catch (e) {
      this.remoteError = errorText(e);
    } finally {
      this.remoteBusy = false;
      this.changed();
    }
  }

  /** The button of a failed step. */
  async retry(action: 'restart' | 'status') {
    if (action === 'restart') {
      this.logs = null;
      this.changed();
      return managed.ensureRunning(true);
    }
    await refreshStatus();
    this.changed();
  }

  async viewLogs() {
    this.logs = await managed.logs();
    this.changed();
  }
}

// ---- Views -----------------------------------------------------------------------------

function FormError({ message }: { message: string }) {
  return (
    <Column key="form-error" padding={[10, 0, 0, 0]}>
      <Text color="error" align="center">
        {message}
      </Text>
    </Column>
  );
}

/** The Apple ID form, or the verification code step. [serverState] is Orchard's session state. */
export function SignInForm({ form, serverState }: { form: SignIn; serverState: string }) {
  if (form.stage === 'credentials' && (form.busy || serverState === 'starting')) {
    return <Loader key="sign-in-busy" />;
  }
  if (form.stage === 'code') {
    const expired = form.secondsLeft === 0;
    return (
      <Column key="sign-in-code">
        <StatusLine icon="shield-check" tone="primary" text="Apple sent a code to your trusted devices." />
        <Spacer size={10} />
        <TextField
          key="code"
          label="Verification code"
          placeholder="123456"
          icon="hash"
          value={form.code}
          digitsOnly
          maxLength={8}
          disabled={expired || form.busy}
          onChange={(value) => form.setCode(value)}
          onSubmit={(value) => {
            form.code = value;
            return form.submitCode();
          }}
        />
        <Spacer size={6} />
        <Text role="bodySmall" color={expired ? 'error' : 'onSurfaceVariant'}>
          {expired ? 'The code expired. Send a new one to continue.' : `Expires in ${form.secondsLeft}s`}
        </Text>
        <Spacer size={14} />
        <Row gap={10}>
          <Column flex={1}>
            <Button label="Verify" wide busy={form.busy} disabled={expired} onPress={() => form.submitCode()} />
          </Column>
          <Button variant="text" label={form.retained == null ? 'Start over' : 'Send new code'} disabled={form.busy} onPress={() => form.resend()} />
        </Row>
        {form.error ? <FormError message={form.error} /> : null}
      </Column>
    );
  }
  return (
    <Column key="sign-in-credentials">
      <TextField
        key="apple-id"
        label="Apple ID"
        placeholder="you@example.com"
        icon="mail"
        value={form.appleId}
        disabled={form.busy}
        onChange={(value) => form.setAppleId(value)}
      />
      <Spacer size={10} />
      <TextField
        key="password"
        label="Password"
        placeholder="••••••••"
        icon="lock"
        obscure
        value={form.password}
        disabled={form.busy}
        onChange={(value) => form.setPassword(value)}
        onSubmit={(value) => {
          form.password = value;
          return form.submitCredentials();
        }}
      />
      <Spacer size={16} />
      <Button label="Sign in" wide busy={form.busy} onPress={() => form.submitCredentials()} />
      {form.error ? <FormError message={form.error} /> : null}
    </Column>
  );
}

/** The whole flow, one full-page step at a time. */
export function SetupView({ flow }: { flow: SetupFlow }) {
  const step = flow.step();
  const shell = { key: step.step, icon: step.icon, title: step.title, message: step.message };
  switch (step.step) {
    case 'busy':
      return <SetupShell {...shell} busy />;
    case 'choose':
      return (
        <SetupShell {...shell}>
          <ChoiceCard
            icon="container"
            title="Run it for me"
            subtitle="Elbert starts and manages a local Orchard for you. Nothing else to install."
            busy={flow.chooseBusy}
            disabled={flow.chooseBusy}
            onPress={() => flow.chooseLocal()}
          />
          <ChoiceCard
            icon="globe"
            title="Connect to a server"
            subtitle="Point Elbert at an Orchard server you already run."
            disabled={flow.chooseBusy}
            onPress={() => flow.chooseRemote(true)}
          />
        </SetupShell>
      );
    case 'remote':
      return (
        <SetupShell {...shell}>
          <TextField
            key="url"
            label="Server URL"
            placeholder="https://orchard.example.com"
            icon="link"
            value={flow.remoteUrl}
            disabled={flow.remoteBusy}
            onChange={(value) => flow.setUrl(value)}
          />
          <TextField
            key="key"
            label="Access key"
            placeholder="••••••••••••••••"
            icon="key-round"
            obscure
            value={flow.remoteKey}
            disabled={flow.remoteBusy}
            onChange={(value) => flow.setKey(value)}
            onSubmit={(value) => {
              flow.remoteKey = value;
              return flow.connect();
            }}
          />
          {flow.remoteError ? <FormError message={flow.remoteError} /> : null}
          <Column key="connect" padding={[8, 0, 0, 0]}>
            <Button label="Connect" wide busy={flow.remoteBusy} onPress={() => flow.connect()} />
          </Column>
          {flow.canHost ? (
            <Button key="back" variant="text" label="Use the built-in server instead" disabled={flow.remoteBusy} onPress={() => flow.chooseRemote(false)} />
          ) : null}
        </SetupShell>
      );
    case 'error': {
      const { retry } = step;
      return (
        <SetupShell {...shell} tone="error">
          {retry ? <Button wide label={step.retryLabel ?? 'Try again'} onPress={() => flow.retry(retry)} /> : null}
          {step.canViewLogs ? <Button variant="text" label={flow.logs == null ? 'View logs' : 'Refresh logs'} onPress={() => flow.viewLogs()} /> : null}
          {flow.logs == null ? null : <LogBox text={flow.logs} maxHeight={220} />}
        </SetupShell>
      );
    }
    default:
      return (
        <SetupShell {...shell}>
          <SignInForm form={flow.signIn} serverState={status?.state ?? 'unconfigured'} />
        </SetupShell>
      );
  }
}
