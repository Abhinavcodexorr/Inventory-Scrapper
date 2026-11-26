import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import { useSnackbar } from 'notistack';
import { getDealer, syncDealer, updateDealer } from '../api/dealers';
import { getErrorMessage } from '../api/client';

const REQUIRED_KEYS: Record<string, string[]> = {
  browser: ['list_url'],
  json_api: ['endpoint', 'field_map'],
};

/** One-click fixes the developers reach for most. Each only sets the keys it names. */
const PRESETS: { label: string; hint: string; apply: (c: Record<string, unknown>) => void }[] = [
  {
    label: 'Proxy off',
    hint: 'use_proxy: false. For sites that load fine from the server, or a proxy that errors.',
    apply: (c) => {
      c.use_proxy = false;
    },
  },
  {
    label: 'Proxy on',
    hint: 'Removes use_proxy so the Canadian proxy is used. For sites that block the server.',
    apply: (c) => {
      delete c.use_proxy;
    },
  },
  {
    label: 'Use real Chrome',
    hint: 'browser_channel: chrome and native_user_agent: true. For sites that refuse the bundled browser.',
    apply: (c) => {
      c.browser_channel = 'chrome';
      c.native_user_agent = true;
    },
  },
  {
    label: 'Single page',
    hint: 'max_pages: 1 and drops total_path. For a feed that returns everything at once.',
    apply: (c) => {
      c.max_pages = 1;
      delete c.total_path;
    },
  },
];

interface Props {
  dealerId: number | null;
  onClose: () => void;
}

/**
 * Edit a dealer's adapter mode and scrape config without leaving the page. The server
 * validates on save and its message is shown as is; "Save & sync now" saves and
 * starts a scrape so the fix can be checked straight away.
 */
export function EditConfigDialog({ dealerId, onClose }: Props) {
  const open = dealerId !== null;
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();

  const dealerQ = useQuery({
    queryKey: ['dealers', 'config-edit', dealerId],
    queryFn: () => getDealer(dealerId as number),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
  });
  const dealer = dealerQ.data;

  const [mode, setMode] = useState('browser');
  const [text, setText] = useState('{}');
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!dealer) return;
    setMode(dealer.adapter_mode);
    setText(JSON.stringify(dealer.scrape_config ?? {}, null, 2));
    setServerError(null);
  }, [dealer]);

  const parsed = useMemo(() => {
    try {
      const value = JSON.parse(text || '{}') as unknown;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return { error: 'The config must be a JSON object' as string | null, value: null };
      }
      return { error: null, value: value as Record<string, unknown> };
    } catch (e) {
      return { error: `Invalid JSON: ${e instanceof Error ? e.message : 'cannot parse'}`, value: null };
    }
  }, [text]);

  const missing = useMemo(
    () => (parsed.value ? (REQUIRED_KEYS[mode] ?? []).filter((k) => !(k in parsed.value)) : []),
    [parsed.value, mode],
  );

  const save = useMutation({
    mutationFn: async (andSync: boolean) => {
      if (!dealer || !parsed.value) throw new Error(parsed.error ?? 'Nothing to save');
      await updateDealer(dealer.id, { adapter_mode: mode, scrape_config: parsed.value });
      if (andSync) await syncDealer(dealer.id);
      return andSync;
    },
    onSuccess: (andSync) => {
      enqueueSnackbar(andSync ? 'Config saved. Sync started.' : 'Config saved.', { variant: 'success' });
      qc.invalidateQueries({ queryKey: ['dealers'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (err) => setServerError(getErrorMessage(err, 'Could not save the config')),
  });

  const applyPreset = (apply: (c: Record<string, unknown>) => void) => {
    if (!parsed.value) return;
    const next = { ...parsed.value };
    apply(next);
    setText(JSON.stringify(next, null, 2));
    setServerError(null);
  };

  const busy = save.isPending;
  const canSave = !!dealer && !parsed.error && !busy;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 0.5 }}>
        Edit config{dealer ? `: ${dealer.name}` : ''}
        {dealer && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 400 }}>
            {dealer.base_url}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent>
        {dealerQ.isLoading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress size={28} />
          </Box>
        )}
        {dealerQ.isError && <Alert severity="error">{getErrorMessage(dealerQ.error, 'Could not load this dealer')}</Alert>}
        {dealer && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            <FormControl size="small" sx={{ maxWidth: 420 }}>
              <InputLabel>Adapter mode</InputLabel>
              <Select label="Adapter mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                <MenuItem value="browser">browser: renders the site like a visitor would</MenuItem>
                <MenuItem value="json_api">json_api: calls a structured inventory endpoint</MenuItem>
                {mode !== 'browser' && mode !== 'json_api' && <MenuItem value={mode}>{mode}</MenuItem>}
              </Select>
            </FormControl>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                Quick fixes
              </Typography>
              {PRESETS.map((p) => (
                <Chip
                  key={p.label}
                  label={p.label}
                  size="small"
                  variant="outlined"
                  title={p.hint}
                  disabled={!parsed.value}
                  onClick={() => applyPreset(p.apply)}
                />
              ))}
              <Chip
                label="Format JSON"
                size="small"
                variant="outlined"
                disabled={!parsed.value}
                onClick={() => applyPreset(() => undefined)}
              />
            </Box>

            {dealer.last_sync_status && dealer.last_sync_status !== 'success' && (
              <Alert severity="warning" sx={{ '& .MuiAlert-message': { minWidth: 0 } }}>
                Last sync: <strong>{dealer.last_sync_status}</strong>
                {dealer.last_error ? ` — ${dealer.last_error}` : ''}
              </Alert>
            )}
            {missing.length > 0 && (
              <Alert severity="warning">
                {`Missing required ${missing.length > 1 ? 'keys' : 'key'} for ${mode} mode: ${missing.join(', ')}.`}
              </Alert>
            )}
            {serverError && <Alert severity="error">{serverError}</Alert>}

            <TextField
              label="Scrape config (JSON)"
              multiline
              minRows={14}
              maxRows={26}
              fullWidth
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setServerError(null);
              }}
              error={!!parsed.error}
              helperText={parsed.error ?? ' '}
              slotProps={{ input: { sx: { fontFamily: 'ui-monospace, "Geist Mono", monospace', fontSize: 13 } } }}
            />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="outlined" disabled={!canSave} onClick={() => save.mutate(false)}>
          Save
        </Button>
        <Button variant="contained" disabled={!canSave} onClick={() => save.mutate(true)}>
          {busy ? 'Saving…' : 'Save & sync now'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
