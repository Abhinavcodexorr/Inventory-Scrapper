import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Box, Button, IconButton, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import SyncRoundedIcon from '@mui/icons-material/SyncRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNew';
import { useSnackbar } from 'notistack';
import {
  PROBLEM_GROUP_LABEL,
  listProblems,
  syncDealer,
  type DealerProblem,
  type ProblemGroup,
} from '../api/dealers';
import { getErrorMessage } from '../api/client';
import { DataTable, ExpandableError, FilterBar, PageHeader, SearchField, Surface, type Column } from '../components/ui';
import { EditConfigDialog } from '../components/EditConfigDialog';
import { useDebouncedValue } from '../utils/useDebouncedValue';
import { formatRelative } from '../utils/format';

const GROUPS = Object.keys(PROBLEM_GROUP_LABEL) as ProblemGroup[];

const GROUP_HINT: Record<ProblemGroup, string> = {
  proxy: 'The proxy login or gateway failed (407, 502). Check the proxy plan, or turn the proxy off for the dealer.',
  site: 'The website refused or dropped the connection (blocked, timeout, certificate). May need the proxy or real Chrome.',
  config: 'The config does not match the site: same cars repeated, wrong address, or cards that cannot be read.',
  no_vehicles: 'The run found no cars at all. The site may be empty, or load its cars a different way.',
  incomplete: 'It found fewer cars than before and the safety rule held the result back. Nothing was removed.',
  other: 'A failure that does not fit the other groups. Open the full error.',
};

/**
 * Developer view of everything that is failing: grouped by why, with the newest error and
 * a config editor on each row, so a fix can be made and tested without leaving the page.
 */
export function DeveloperPage() {
  const navigate = useNavigate();
  const theme = useTheme();
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();

  const [group, setGroup] = useState<ProblemGroup | ''>('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const q = useDebouncedValue(search);

  const problemsQ = useQuery({
    queryKey: ['dealers', 'problems', group, q],
    queryFn: () => listProblems({ group: group || undefined, q: q || undefined }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const data = problemsQ.data;

  const sync = useMutation({
    mutationFn: syncDealer,
    onSuccess: () => {
      enqueueSnackbar('Sync started', { variant: 'info' });
      qc.invalidateQueries({ queryKey: ['dealers'] });
    },
    onError: (err) => enqueueSnackbar(getErrorMessage(err, 'Could not start the sync'), { variant: 'error' }),
  });

  const color: Record<ProblemGroup, string> = {
    proxy: theme.palette.warning.main,
    site: theme.palette.warning.main,
    config: theme.palette.error.main,
    no_vehicles: theme.palette.error.main,
    incomplete: theme.palette.info.main,
    other: theme.palette.text.secondary,
  };

  const columns: Column<DealerProblem>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Dealership',
        minWidth: 210,
        hideable: false,
        value: (d) => d.name,
        render: (d) => (
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" noWrap sx={{ fontWeight: 560 }}>
              {d.name}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
              {d.base_url.replace(/^https?:\/\//, '')}
            </Typography>
          </Box>
        ),
      },
      {
        key: 'group',
        header: 'Type',
        width: 170,
        value: (d) => PROBLEM_GROUP_LABEL[d.group],
        render: (d) => (
          <Tooltip title={GROUP_HINT[d.group]}>
            <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color[d.group], flexShrink: 0 }} />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {PROBLEM_GROUP_LABEL[d.group]}
              </Typography>
            </Box>
          </Tooltip>
        ),
      },
      {
        key: 'last_error',
        header: 'Latest error',
        minWidth: 320,
        sortable: false,
        value: (d) => d.last_error_label,
        render: (d) =>
          d.last_error ? (
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {d.last_error_label}
              </Typography>
              <ExpandableError text={d.last_error} />
            </Box>
          ) : (
            <Typography variant="body2" color="text.disabled">
              No error text saved
            </Typography>
          ),
      },
      {
        key: 'adapter_mode',
        header: 'Mode',
        width: 140,
        value: (d) => d.adapter_mode,
        render: (d) => (
          <Box>
            <Typography variant="body2">{d.adapter_mode}</Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
              {d.website_provider ?? '—'}
            </Typography>
          </Box>
        ),
      },
      {
        key: 'inventory_count',
        header: 'Cars held',
        width: 100,
        align: 'right',
        value: (d) => d.inventory_count,
        render: (d) => <Typography variant="body2">{d.inventory_count.toLocaleString()}</Typography>,
      },
      {
        key: 'last_synced_at',
        header: 'Last sync',
        width: 120,
        value: (d) => d.last_synced_at,
        render: (d) => <Typography variant="body2">{formatRelative(d.last_synced_at)}</Typography>,
      },
      {
        key: 'actions',
        header: '',
        width: 150,
        sortable: false,
        hideable: false,
        align: 'right',
        render: (d) => (
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.25 }} onClick={(e) => e.stopPropagation()}>
            <Tooltip title="Edit config">
              <IconButton size="small" onClick={() => setEditing(d.id)} aria-label={`Edit config for ${d.name}`}>
                <EditRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Sync now">
              <span>
                <IconButton
                  size="small"
                  disabled={sync.isPending && sync.variables === d.id}
                  onClick={() => sync.mutate(d.id)}
                  aria-label={`Sync ${d.name} now`}
                >
                  <SyncRoundedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Open dealer page">
              <IconButton size="small" onClick={() => navigate(`/dealers/${d.id}`)} aria-label={`Open ${d.name}`}>
                <OpenInNewRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate, sync.isPending, sync.variables, theme],
  );

  return (
    <Box>
      <PageHeader
        eyebrow="Developer"
        title="Failed cases"
        description="Every active dealership whose last sync failed or was not trusted, grouped by why. Edit the config here, then sync it to check the fix."
      />

      <Surface sx={{ p: 2, mb: 2 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={group || null}
            aria-label="Filter failed cases by type"
            onChange={(_, next: ProblemGroup | null) => setGroup(next ?? '')}
            sx={{ flexWrap: 'wrap' }}
          >
            {GROUPS.map((g) => (
              <Tooltip key={g} title={GROUP_HINT[g]}>
                <ToggleButton value={g} sx={{ textTransform: 'none', px: 1.5, gap: 0.75 }}>
                  <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color[g] }} />
                  {PROBLEM_GROUP_LABEL[g]}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {data ? data.counts[g].toLocaleString() : ''}
                  </Typography>
                </ToggleButton>
              </Tooltip>
            ))}
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary">
            {data ? `${data.total.toLocaleString()} failing in total` : ''}
          </Typography>
          {group && (
            <Button size="small" onClick={() => setGroup('')}>
              Show all
            </Button>
          )}
        </Box>
      </Surface>

      <FilterBar>
        <SearchField value={search} onChange={setSearch} placeholder="Search name or website" />
      </FilterBar>

      <DataTable
        rows={data?.items ?? []}
        columns={columns}
        getRowId={(d) => d.id}
        loading={problemsQ.isLoading}
        rowNoun="failed dealerships"
        storageKey="developer-problems"
        pageSize={50}
        empty={
          <Box sx={{ py: 6, textAlign: 'center' }}>
            <Typography variant="body1" sx={{ fontWeight: 600 }}>
              Nothing is failing here
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {group ? `No dealership is in "${PROBLEM_GROUP_LABEL[group]}" right now.` : 'Every active dealership last synced fine.'}
            </Typography>
          </Box>
        }
        onRowClick={(d) => setEditing(d.id)}
      />

      <EditConfigDialog dealerId={editing} onClose={() => setEditing(null)} />
    </Box>
  );
}
