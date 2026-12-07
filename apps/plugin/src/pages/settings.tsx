// The Apple Music page in Elbert's Settings — the compact mirror of the
// section's setup flow: on/off, run-it-for-me versus a remote server, the
// live Apple session (with the sign-in form when it needs one), sign out, and
// whether plays are reported back to Apple.

import {
  Button,
  Card,
  Column,
  type Page,
  Row,
  type SchemeRole,
  Segmented,
  SettingsHeader,
  Spacer,
  StatusLine,
  SwitchRow,
  Text,
  TextField,
} from '@evolvedmesh/elbert-plugin-sdk';
import {
  onConnectionChange,
  refreshStatus,
  saveRemote,
  setEnabled,
  setManaged,
  setPlayHistoryEnabled,
  settings,
  status,
  storedApiKey,
  watchStatus,
} from '../connection';
import { orchard } from '../orchard/client';
import { managed, type Phase } from '../orchard/managed';
import { definePage, errorText, onClose } from './common';
import { runPrivacyImport } from './privacy';
import { SignIn, SignInForm } from './setup';

interface Model {
  signIn: SignIn;
  canHost: boolean;
  managedBusy: boolean;
  url: string;
  key: string;
  remoteBusy: boolean;
  test: { ok: boolean; text: string } | null;
  importedNote: string | null;
}

function managedLine(phase: Phase): [icon: string, tone: SchemeRole, text: string] {
  switch (phase) {
    case 'healthy':
      return ['circle-check', 'primary', `Running on ${managed.serverUrl}`];
    case 'downloading':
      return ['download', 'primary', 'Downloading…'];
    case 'starting':
    case 'extracting':
      return ['loader-circle', 'primary', 'Starting…'];
    case 'migrating':
      return ['loader-circle', 'primary', 'Moving your setup over…'];
    case 'stopped':
      return ['circle-pause', 'onSurfaceVariant', 'Stopped'];
    case 'error':
      return ['circle-x', 'error', managed.message ?? 'Failed to start'];
    default:
      return ['circle-dashed', 'onSurfaceVariant', 'Not started'];
  }
}

// ---- Views -----------------------------------------------------------------------------

function ManagedControls({ m, page }: { m: Model; page: Page }) {
  const [icon, tone, text] = managedLine(managed.phase);
  const running = managed.phase === 'healthy';
  const run = async (action: 'start' | 'stop') => {
    m.managedBusy = true;
    page.refresh();
    try {
      if (action === 'stop') await managed.stop();
      else await managed.ensureRunning(true);
    } finally {
      m.managedBusy = false;
      page.refresh();
    }
  };
  return (
    <Card key="managed" tone="high">
      <Column align="start">
        <StatusLine icon={icon} tone={tone} text={text} />
        <Spacer size={10} />
        <Row gap={8} wrap>
          <Button variant="outlined" icon="refresh-cw" label={running ? 'Restart' : 'Start'} disabled={m.managedBusy} onPress={() => run('start')} />
          {running ? <Button variant="outlined" icon="square" label="Stop" disabled={m.managedBusy} onPress={() => run('stop')} /> : null}
        </Row>
        <Spacer size={8} />
        <Text role="bodySmall" color="onSurfaceVariant">
          Open the Apple Music tab to finish signing in.
        </Text>
      </Column>
    </Card>
  );
}

async function saveServer(m: Model, page: Page, test: boolean) {
  m.remoteBusy = true;
  m.test = null;
  page.refresh();
  try {
    const result = await saveRemote(m.url, m.key, test);
    if (result) m.test = { ok: result.success, text: result.success ? 'Connected to Orchard.' : (result.error ?? 'Connection failed') };
    await refreshStatus();
  } catch (e) {
    m.test = { ok: false, text: errorText(e) };
  } finally {
    m.remoteBusy = false;
    page.refresh();
  }
}

function RemoteFields({ m, page }: { m: Model; page: Page }) {
  const set = (field: 'url' | 'key', value: string) => {
    m[field] = value;
    page.refresh();
  };
  const tone: SchemeRole = m.test?.ok ? 'primary' : 'error';
  return (
    <Column key="remote">
      <TextField key="url" label="Server URL" placeholder="https://orchard.your-domain.com" icon="link" value={m.url} onChange={(value) => set('url', value)} />
      <Spacer size={10} />
      <TextField key="key" label="API key" placeholder="••••••••••••••••" icon="key-round" obscure value={m.key} onChange={(value) => set('key', value)} />
      {m.test ? (
        <Column key="test" padding={[10, 0, 0, 0]}>
          <StatusLine icon={m.test.ok ? 'circle-check' : 'circle-x'} tone={tone} textColor={tone} iconSize={16} gap={6} role="bodySmall" text={m.test.text} />
        </Column>
      ) : null}
      <Column key="buttons" padding={[12, 0, 0, 0]}>
        <Row gap={8} wrap>
          <Button variant="outlined" icon="plug" label="Test connection" disabled={m.remoteBusy} onPress={() => saveServer(m, page, true)} />
          <Button variant="tonal" icon="save" label="Save" disabled={m.remoteBusy} onPress={() => saveServer(m, page, false)} />
        </Row>
      </Column>
    </Column>
  );
}

async function logOut(page: Page) {
  try {
    await orchard.logout();
  } catch (e) {
    await elbert.ui.toast(errorText(e));
  }
  await refreshStatus();
  page.refresh();
}

/** The session card: one status line, then sign out or the sign-in form. */
function session(m: Model, page: Page) {
  if (!orchard.isConfigured) return <StatusLine icon="user-round-x" tone="onSurfaceVariant" text="Not connected to an Orchard server yet." />;
  const st = status;
  if (!st) return <StatusLine spinner text="Checking session…" />;
  switch (st.wrapper.state) {
    case 'installing':
      return <StatusLine spinner text="Installing the Apple Music component…" />;
    case 'failed':
      return <StatusLine icon="triangle-alert" tone="error" text={st.wrapper.error ?? 'The Apple Music component failed to install.'} />;
    case 'unsupported':
      return <StatusLine icon="circle-x" tone="error" text="This server's processor is not supported." />;
  }
  if (st.state === 'ready') {
    return (
      <Column key="ready" align="start">
        <StatusLine icon="circle-check" tone="primary" text={st.storefront ? `Signed in · storefront ${st.storefront}` : 'Signed in'} />
        {st.subscribed ? null : (
          <Column key="no-subscription" padding={[6, 0, 0, 0]}>
            <Text role="bodySmall" color="onSurfaceVariant">
              No active subscription was detected on this account.
            </Text>
          </Column>
        )}
        <Column key="logout" padding={[10, 0, 0, 0]}>
          <Button variant="outlined" icon="log-out" label="Log out" onPress={() => logOut(page)} />
        </Column>
      </Column>
    );
  }
  // unconfigured / failed / awaiting_2fa / starting: the form, which shows its
  // own progress — a separate spinner for `starting` would drop the code step.
  const [icon, tone, text]: [string, SchemeRole, string] =
    st.state === 'failed'
      ? ['circle-x', 'error', st.error ?? 'Sign-in failed.']
      : st.state === 'awaiting_2fa'
        ? ['shield-check', 'primary', 'Enter the verification code Apple sent you.']
        : ['user-round-x', 'onSurfaceVariant', st.state === 'starting' ? 'Signing in…' : 'Not signed in to Apple Music yet.'];
  return (
    <Column key="sign-in">
      <StatusLine icon={icon} tone={tone} text={text} />
      <Spacer size={12} />
      <SignInForm form={m.signIn} serverState={st.state} />
    </Column>
  );
}

async function showImported(m: Model, page: Page) {
  const at = await elbert.storage.get<number>('privacyImportedAt');
  if (!at) return;
  const d = new Date(at);
  m.importedNote = `Last imported ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.`;
  page.refresh();
}

/** The sign-in form follows a server that moved on by itself (another device, a resumed session). */
function syncSignIn(m: Model) {
  const st = status;
  if (st && st.state !== 'ready') m.signIn.sync(st.state, st.state === 'failed' ? st.error : undefined);
}

definePage<Model>('settings', {
  open(page) {
    const m: Model = {
      signIn: new SignIn(() => page.refresh()),
      canHost: false,
      managedBusy: false,
      url: settings.orchardServerUrl,
      key: '',
      remoteBusy: false,
      test: null,
      importedNote: null,
    };
    const changed = () => {
      syncSignIn(m);
      page.refresh();
    };
    syncSignIn(m);
    onClose(page, () => m.signIn.dispose());
    onClose(page, watchStatus());
    onClose(page, onConnectionChange(changed));
    onClose(page, managed.onChange(changed));
    void managed.isSupported().then((v) => {
      m.canHost = v;
      page.refresh();
    });
    void storedApiKey().then((k) => {
      if (k && !m.key) {
        m.key = k;
        page.refresh();
      }
    });
    void showImported(m, page);
    return m;
  },
  render(m, page) {
    const showManaged = settings.orchardManaged && m.canHost;
    return (
      <Column>
        <SettingsHeader
          key="header"
          icon="music-4"
          title="Apple Music (Orchard)"
          description="Streams and downloads from your Apple Music subscription through Orchard, a small server that signs in as you."
          value={settings.orchardEnabled}
          onChange={(value) => setEnabled(value)}
        />
        {settings.orchardEnabled ? (
          <Column key="server">
            <Spacer size={14} />
            {m.canHost ? (
              <Column key="mode" align="start">
                <Segmented
                  value={settings.orchardManaged ? 'managed' : 'remote'}
                  options={[
                    { value: 'managed', label: 'Run it for me', icon: 'container' },
                    { value: 'remote', label: 'Remote server', icon: 'globe' },
                  ]}
                  onChange={(value) => setManaged(value === 'managed')}
                />
              </Column>
            ) : null}
            <Spacer key="gap" size={12} />
            {showManaged ? <ManagedControls m={m} page={page} /> : <RemoteFields m={m} page={page} />}
            <Spacer key="session-gap" size={16} />
            <Card key="session" tone="high">
              {session(m, page)}
            </Card>
            <Spacer key="history-gap" size={16} />
            <SwitchRow
              key="history"
              title="Listening history"
              subtitle={
                settings.orchardPlayHistoryEnabled
                  ? 'Apple Music tracks played here appear in your Recently Played and shape your recommendations.'
                  : "Apple won't be told what you play here. Playback, streaming and downloads are unaffected."
              }
              value={settings.orchardPlayHistoryEnabled}
              onChange={(value) => setPlayHistoryEnabled(value)}
            />
          </Column>
        ) : null}
        {/* Needs no Orchard: it reads a file Apple sends you. */}
        <Column key="import" align="start">
          <Spacer size={24} />
          <Text role="bodyMedium">Apple Music listening history</Text>
          <Spacer size={2} />
          <Text role="bodySmall" color="onSurfaceVariant">
            Brings in what you played in the Apple Music app on your iPhone, Mac and other devices. First, request a copy of your data at privacy.apple.com and
            choose "Apple Media Services information". When it arrives, unzip it and pick "Apple Music Play Activity.csv". You can check the results and choose
            where they go before anything is sent.
          </Text>
          <Spacer size={10} />
          <Button
            icon="music-4"
            label="Import play activity CSV"
            onPress={async () => {
              await runPrivacyImport();
              await showImported(m, page);
            }}
          />
          {m.importedNote ? (
            <Column key="imported" padding={[6, 0, 0, 0]}>
              <Text role="bodySmall" color="onSurfaceVariant">
                {m.importedNote}
              </Text>
            </Column>
          ) : null}
        </Column>
      </Column>
    );
  },
});
