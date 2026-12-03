import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import FilterAltOffRoundedIcon from '@mui/icons-material/FilterAltOffRounded';
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  CircularProgress,
  ClickAwayListener,
  Container,
  Dialog,
  DialogContent,
  Drawer,
  IconButton,
  InputAdornment,
  Link as MuiLink,
  Paper,
  Popper,
  Slider,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme
} from '@mui/material';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  useTransition
} from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useWatchlist } from '@/hooks/use-watchlist';
import { useHiddenCoins } from '@/hooks/use-hidden-coins';
import { fetchBscAlphaTokens, type BscAlphaToken } from '@/services/binance-alpha';
import { getCoinMarketCapUrl } from '@/services/coinmarketcap';
import { TokenContextMenu } from '@/components/molecules/token-context-menu';
import { WatchlistFeedback } from '@/components/molecules/watchlist-feedback';
import {
  TokenTableSortControl,
  TokenTable,
  type TokenTableRowData,
  type TokenTableSortDirection,
  type TokenTableSortField
} from '@/components/organisms/token-table';

const MemoizedTokenTable = memo(TokenTable);

type SortPreference = {
  field: TokenTableSortField;
  direction: TokenTableSortDirection;
};

const SORT_PREFERENCE_STORAGE_KEY = 'crypto-dashboard:sort-preference';
const FILTER_PREFERENCE_STORAGE_KEY = 'crypto-dashboard:filter-preference';
const FILTER_LOADING_MINIMUM_MS = 600;
const DEFAULT_SORT_PREFERENCE: SortPreference = { field: 'marketCap', direction: 'asc' };
const TOTAL_SUPPLY_FILTERS = [
  { label: '1B', value: 1_000_000_000 },
  { label: '10B', value: 10_000_000_000 },
  { label: '100B', value: 100_000_000_000 }
] as const;
type TotalSupplyFilter = (typeof TOTAL_SUPPLY_FILTERS)[number]['value'];
const UNLOCK_STEP = 5;
const UNLOCK_MAX = 100;
const MIN_UNLOCK_FILTERS = [
  0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95
] as const;
type MinUnlockFilter = (typeof MIN_UNLOCK_FILTERS)[number];
const DEFAULT_MIN_UNLOCK_FILTER: MinUnlockFilter = 0;
const UNLOCK_FILTERS = [
  5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100
] as const;
type UnlockFilter = (typeof UNLOCK_FILTERS)[number];
const DEFAULT_UNLOCK_FILTER: UnlockFilter = UNLOCK_MAX;
type FilterPreference = {
  totalSupplyFilters: TotalSupplyFilter[];
  minUnlockFilter: MinUnlockFilter;
  maxUnlockFilter: UnlockFilter;
};
const DEFAULT_FILTER_PREFERENCE: FilterPreference = {
  totalSupplyFilters: [],
  minUnlockFilter: DEFAULT_MIN_UNLOCK_FILTER,
  maxUnlockFilter: DEFAULT_UNLOCK_FILTER
};

type TokenContextMenuState = { token: BscAlphaToken; mouseX: number; mouseY: number };

function isSortField(value: string | undefined): value is TokenTableSortField {
  return value === 'marketCap' || value === 'fdv' || value === 'unlockedPercent';
}

function isSortDirection(value: string | undefined): value is TokenTableSortDirection {
  return value === 'asc' || value === 'desc';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTotalSupplyFilter(value: unknown): value is TotalSupplyFilter {
  return TOTAL_SUPPLY_FILTERS.some(({ value: supply }) => supply === value);
}

function isMinUnlockFilter(value: unknown): value is MinUnlockFilter {
  return MIN_UNLOCK_FILTERS.some((filter) => filter === value);
}

function isUnlockFilter(value: unknown): value is UnlockFilter {
  return UNLOCK_FILTERS.some((filter) => filter === value);
}

function parseFilterPreference(value: string | null): FilterPreference {
  if (!value) {
    return DEFAULT_FILTER_PREFERENCE;
  }

  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(value);
  } catch (error) {
    console.error('Unable to parse the saved filter preferences.', error);
    return DEFAULT_FILTER_PREFERENCE;
  }

  if (!isRecord(parsedValue)) {
    console.error('The saved filter preferences have an unexpected format.');
    return DEFAULT_FILTER_PREFERENCE;
  }

  const rawTotalSupplyFilters = parsedValue.totalSupplyFilters;
  const totalSupplyFilters = Array.isArray(rawTotalSupplyFilters)
    ? rawTotalSupplyFilters.filter(isTotalSupplyFilter)
    : [];
  const minUnlockFilter = parsedValue.minUnlockFilter;
  const maxUnlockFilter = parsedValue.maxUnlockFilter;
  if (
    !Array.isArray(rawTotalSupplyFilters) ||
    totalSupplyFilters.length !== rawTotalSupplyFilters.length ||
    !isMinUnlockFilter(minUnlockFilter) ||
    !isUnlockFilter(maxUnlockFilter) ||
    minUnlockFilter > maxUnlockFilter
  ) {
    console.error('The saved filter preferences have an unexpected format.');
    return DEFAULT_FILTER_PREFERENCE;
  }

  return {
    totalSupplyFilters: Array.from(new Set(totalSupplyFilters)),
    minUnlockFilter,
    maxUnlockFilter
  };
}

function readFilterPreference(): FilterPreference {
  if (typeof window === 'undefined') {
    return DEFAULT_FILTER_PREFERENCE;
  }

  try {
    return parseFilterPreference(window.localStorage.getItem(FILTER_PREFERENCE_STORAGE_KEY));
  } catch (error) {
    console.error('Unable to access the saved filter preferences.', error);
    return DEFAULT_FILTER_PREFERENCE;
  }
}

function readSortPreference(): SortPreference {
  if (typeof window === 'undefined') {
    return DEFAULT_SORT_PREFERENCE;
  }

  const savedPreference = window.localStorage.getItem(SORT_PREFERENCE_STORAGE_KEY);
  if (!savedPreference) {
    return DEFAULT_SORT_PREFERENCE;
  }

  const [field, direction, ...extra] = savedPreference.split(':');
  if (extra.length === 0 && isSortField(field) && isSortDirection(direction)) {
    return { field, direction };
  }

  return DEFAULT_SORT_PREFERENCE;
}

function TotalSupplyFilter({
  value,
  onChange
}: {
  value: TotalSupplyFilter[];
  onChange: (value: TotalSupplyFilter[]) => void;
}) {
  const [draft, setDraft] = useState<TotalSupplyFilter[] | null>(null);
  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
    setDraft(null);
  }
  const selectedFilters = draft ?? value;

  function select(next: TotalSupplyFilter[]) {
    if (
      next.length === selectedFilters.length &&
      next.every((supply) => selectedFilters.includes(supply))
    ) {
      return;
    }
    setDraft(next);
    onChange(next);
  }

  return (
    <Box
      role="group"
      aria-label="Filter by total supply"
      className="p-crypto-dashboard__quick-filter"
    >
      <Typography className="p-crypto-dashboard__quick-filter-label">Total supply</Typography>
      <Box className="p-crypto-dashboard__quick-filter-options">
        <Chip
          label="All"
          clickable
          aria-pressed={selectedFilters.length === 0}
          variant={selectedFilters.length === 0 ? 'filled' : 'outlined'}
          color={selectedFilters.length === 0 ? 'primary' : 'default'}
          onClick={() => select([])}
          className="p-crypto-dashboard__quick-filter-chip"
        />
        {TOTAL_SUPPLY_FILTERS.map(({ label, value: supply }) => {
          const selected = selectedFilters.includes(supply);
          return (
            <Chip
              key={supply}
              label={label}
              clickable
              aria-pressed={selected}
              variant={selected ? 'filled' : 'outlined'}
              color={selected ? 'primary' : 'default'}
              onClick={() =>
                select(
                  selected
                    ? selectedFilters.filter((item) => item !== supply)
                    : [...selectedFilters, supply]
                )
              }
              className="p-crypto-dashboard__quick-filter-chip"
            />
          );
        })}
      </Box>
    </Box>
  );
}

function UnlockRangeSlider({
  minimum,
  maximum,
  onChange
}: {
  minimum: MinUnlockFilter;
  maximum: UnlockFilter;
  onChange: (minimum: MinUnlockFilter, maximum: UnlockFilter) => void;
}) {
  const [draft, setDraft] = useState<number[] | null>(null);
  const [previousRange, setPreviousRange] = useState([minimum, maximum]);
  if (previousRange[0] !== minimum || previousRange[1] !== maximum) {
    setPreviousRange([minimum, maximum]);
    setDraft(null);
  }
  const range = draft ?? [minimum, maximum];

  function commitRange(value: number[]) {
    const min = Math.min(
      UNLOCK_MAX - UNLOCK_STEP,
      Math.max(0, Math.round(value[0] / UNLOCK_STEP) * UNLOCK_STEP)
    );
    const max = Math.min(
      UNLOCK_MAX,
      Math.max(UNLOCK_STEP, Math.round(value[1] / UNLOCK_STEP) * UNLOCK_STEP)
    );
    if (isMinUnlockFilter(min) && isUnlockFilter(max)) {
      setDraft(min === minimum && max === maximum ? null : [min, max]);
      onChange(min, max);
    }
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLInputElement)) return;
    const index = Number(event.target.dataset.index);
    if (index !== 0 && index !== 1) return;

    let value: number;
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowRight':
      case 'PageUp':
        value = range[index] + UNLOCK_STEP;
        break;
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'PageDown':
        value = range[index] - UNLOCK_STEP;
        break;
      case 'Home':
        value = index === 0 ? 0 : UNLOCK_STEP;
        break;
      case 'End':
        value = index === 0 ? UNLOCK_MAX - UNLOCK_STEP : UNLOCK_MAX;
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    const next = [...range];
    next[index] =
      index === 0
        ? Math.max(0, Math.min(value, UNLOCK_MAX - UNLOCK_STEP, range[1]))
        : Math.min(UNLOCK_MAX, Math.max(value, UNLOCK_STEP, range[0]));
    commitRange(next);
  }

  return (
    <Box className="p-crypto-dashboard__unlock-slider" onKeyDownCapture={handleKeyDown}>
      <Slider
        className="p-crypto-dashboard__unlock-control"
        value={range}
        min={0}
        max={UNLOCK_MAX}
        step={UNLOCK_STEP}
        track={false}
        marks={[...MIN_UNLOCK_FILTERS, DEFAULT_UNLOCK_FILTER].map((value) => ({
          value,
          label: range.some(
            (endpoint) => Math.round(endpoint / UNLOCK_STEP) * UNLOCK_STEP === value
          ) ? (
            <span className="p-crypto-dashboard__unlock-mark-value p-crypto-dashboard__unlock-mark-value--selected">
              {value}
            </span>
          ) : undefined
        }))}
        slotProps={{
          mark: { className: 'p-crypto-dashboard__unlock-tick' },
          markLabel: { className: 'p-crypto-dashboard__unlock-mark' },
          thumb: { className: 'p-crypto-dashboard__unlock-thumb' },
          track: { className: 'p-crypto-dashboard__unlock-track' }
        }}
        disableSwap
        getAriaLabel={(index) => (index === 0 ? 'Minimum unlock' : 'Maximum unlock')}
        getAriaValueText={(value) => `${value}%`}
        onChange={(_, value, activeThumb) => {
          if (Array.isArray(value)) {
            const next = [...value];
            if (activeThumb === 0) next[0] = Math.min(next[0], UNLOCK_MAX - UNLOCK_STEP);
            if (activeThumb === 1) next[1] = Math.max(next[1], UNLOCK_STEP);
            setDraft(next);
          }
        }}
        onChangeCommitted={(_, value) => {
          if (Array.isArray(value)) commitRange(value);
        }}
      />
    </Box>
  );
}

export function HomePage() {
  const [tokens, setTokens] = useState<BscAlphaToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [sortPreference, setSortPreference] = useState(readSortPreference);
  const [filterPreference, setFilterPreference] = useState(readFilterPreference);
  const [filterPending, startFilterTransition] = useTransition();
  const [filterLoading, setFilterLoading] = useState<number | null>(null);
  const { isWatchlisted, toggleWatchlist, feedback, clearFeedback } = useWatchlist();
  const {
    hiddenCoins,
    isHidden,
    hideCoin,
    unhideCoin,
    feedback: hiddenCoinsFeedback,
    clearFeedback: clearHiddenCoinsFeedback
  } = useHiddenCoins();
  const [contextMenu, setContextMenu] = useState<TokenContextMenuState | null>(null);
  const { totalSupplyFilters, minUnlockFilter, maxUnlockFilter } = filterPreference;
  const [searchQuery, setSearchQuery] = useState('');
  const [filtersAnchor, setFiltersAnchor] = useState<HTMLElement | null>(null);
  // Choices made in the Filters panel; applied only when the user presses Apply.
  const [filterDraft, setFilterDraft] = useState<FilterPreference>(filterPreference);
  const filterDraftActive =
    filterDraft.totalSupplyFilters.length > 0 ||
    filterDraft.minUnlockFilter !== DEFAULT_MIN_UNLOCK_FILTER ||
    filterDraft.maxUnlockFilter !== DEFAULT_UNLOCK_FILTER;
  const theme = useTheme();
  const isSmallScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const normalizedSearch = useDeferredValue(searchQuery.trim().toLowerCase());
  const activeFilterCount =
    (totalSupplyFilters.length > 0 ? 1 : 0) +
    (minUnlockFilter !== DEFAULT_MIN_UNLOCK_FILTER || maxUnlockFilter !== DEFAULT_UNLOCK_FILTER
      ? 1
      : 0);
  const filtersActive = searchQuery.trim() !== '' || activeFilterCount > 0;
  const { field: sortField, direction: sortDirection } = sortPreference;
  useEffect(() => {
    if (filterLoading === null) return;

    const timer = window.setTimeout(() => setFilterLoading(null), FILTER_LOADING_MINIMUM_MS);
    return () => window.clearTimeout(timer);
  }, [filterLoading]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadTokens() {
      setLoading(true);
      setError(null);

      try {
        const result = await fetchBscAlphaTokens(controller.signal);
        setTokens(result);
        setLastUpdated(new Date());
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load Binance Alpha tokens.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadTokens();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    window.localStorage.setItem(
      SORT_PREFERENCE_STORAGE_KEY,
      `${sortPreference.field}:${sortPreference.direction}`
    );
  }, [sortPreference]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FILTER_PREFERENCE_STORAGE_KEY, JSON.stringify(filterPreference));
    } catch (error) {
      console.error('Unable to save the filter preferences.', error);
    }
  }, [filterPreference]);

  const visibleTokens = useMemo(
    () => tokens.filter((token) => !isHidden(token.futuresSymbol)),
    [tokens, isHidden]
  );
  const matchesFilters = useCallback(
    (token: BscAlphaToken) =>
      (normalizedSearch === '' ||
        token.symbol.toLowerCase().includes(normalizedSearch) ||
        token.name.toLowerCase().includes(normalizedSearch) ||
        token.futuresSymbol.toLowerCase().includes(normalizedSearch)) &&
      token.unlockedPercent >= minUnlockFilter &&
      token.unlockedPercent <= maxUnlockFilter &&
      (totalSupplyFilters.length === 0 ||
        totalSupplyFilters.some((supply) => token.totalSupply === supply)),
    [normalizedSearch, totalSupplyFilters, minUnlockFilter, maxUnlockFilter]
  );
  const filteredTokens = useMemo(
    () => visibleTokens.filter(matchesFilters),
    [visibleTokens, matchesFilters]
  );
  const hiddenMatchCount = useMemo(
    () => tokens.filter((token) => isHidden(token.futuresSymbol) && matchesFilters(token)).length,
    [tokens, isHidden, matchesFilters]
  );

  const sortedTokens = useMemo(
    () =>
      [...filteredTokens].sort((first, second) => {
        const firstValue = first[sortField];
        const secondValue = second[sortField];
        if (firstValue === null) {
          return secondValue === null ? 0 : 1;
        }
        if (secondValue === null) {
          return -1;
        }
        return sortDirection === 'asc' ? firstValue - secondValue : secondValue - firstValue;
      }),
    [filteredTokens, sortDirection, sortField]
  );

  const tableRows = useMemo<TokenTableRowData[]>(
    () =>
      sortedTokens.map((token) => ({
        id: token.tokenId,
        futuresSymbol: token.futuresSymbol,
        symbol: token.symbol,
        liquidity: token.liquidity,
        iconUrl: token.iconUrl,
        price: token.price,
        marketCap: token.marketCap,
        fdv: token.fdv,
        totalSupply: token.totalSupply,
        unlockedPercent: token.unlockedPercent,
        circulatingSupply: token.circulatingSupply
      })),
    [sortedTokens]
  );

  function applyFilter(update: () => void) {
    setFilterLoading((current) => (current ?? 0) + 1);
    startFilterTransition(update);
  }

  function applyFilterDraft() {
    const draft = filterDraft;
    setFiltersAnchor(null);
    const changed =
      draft.minUnlockFilter !== minUnlockFilter ||
      draft.maxUnlockFilter !== maxUnlockFilter ||
      draft.totalSupplyFilters.length !== totalSupplyFilters.length ||
      draft.totalSupplyFilters.some((supply) => !totalSupplyFilters.includes(supply));
    if (changed) {
      applyFilter(() =>
        setFilterPreference({ ...draft, totalSupplyFilters: [...draft.totalSupplyFilters] })
      );
    }
  }

  function resetFilterDraft() {
    setFilterDraft({ ...DEFAULT_FILTER_PREFERENCE });
  }

  const openTokenMenu = useCallback(
    (futuresSymbol: string, mouseX: number, mouseY: number) => {
      const token = sortedTokens.find((candidate) => candidate.futuresSymbol === futuresSymbol);
      if (token) {
        setContextMenu({ token, mouseX, mouseY });
      }
    },
    [sortedTokens]
  );

  function handleContextMenuOnOverlay(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const paper = document.querySelector<HTMLElement>('.m-token-context-menu__paper');
    const backdrop = document.querySelector<HTMLElement>('.m-token-context-menu__backdrop');
    const paperPointerEvents = paper?.style.pointerEvents;
    const backdropPointerEvents = backdrop?.style.pointerEvents;
    const row = (() => {
      try {
        if (paper) {
          paper.style.pointerEvents = 'none';
        }
        if (backdrop) {
          backdrop.style.pointerEvents = 'none';
        }
        return (
          document
            .elementFromPoint(event.clientX, event.clientY)
            ?.closest<HTMLElement>('[data-futures-symbol]') ?? null
        );
      } finally {
        if (paper) {
          paper.style.pointerEvents = paperPointerEvents ?? '';
        }
        if (backdrop) {
          backdrop.style.pointerEvents = backdropPointerEvents ?? '';
        }
      }
    })();

    const symbol = row?.dataset.futuresSymbol;
    const token = sortedTokens.find((candidate) => candidate.futuresSymbol === symbol);
    if (token && token.futuresSymbol !== contextMenu?.token.futuresSymbol) {
      openTokenMenu(token.futuresSymbol, event.clientX, event.clientY);
    } else if (!token) {
      setContextMenu(null);
    }
  }

  const handleSort = useCallback((field: TokenTableSortField) => {
    setSortPreference((current) =>
      current.field === field
        ? { field, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { field, direction: field === 'unlockedPercent' ? 'asc' : 'desc' }
    );
  }, []);
  const tableSort = useMemo(
    () => ({ field: sortField, direction: sortDirection, onChange: handleSort }),
    [sortField, sortDirection, handleSort]
  );

  const filtersOpen = filtersAnchor !== null;
  const closeFilters = () => setFiltersAnchor(null);
  function handleFiltersClickAway(event: MouseEvent | TouchEvent) {
    if (event.target instanceof Node && filtersAnchor?.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
    closeFilters();
  }

  const filterPanel = (
    <Box
      role="dialog"
      aria-label="Filters"
      id="p-crypto-dashboard-filters"
      className="p-crypto-dashboard__filters"
    >
      <IconButton
        aria-label="Close filters"
        onClick={closeFilters}
        sx={{ position: 'absolute', top: -8, right: -8 }}
      >
        <CloseRoundedIcon />
      </IconButton>
      <TotalSupplyFilter
        value={filterDraft.totalSupplyFilters}
        onChange={(value) => setFilterDraft((draft) => ({ ...draft, totalSupplyFilters: value }))}
      />
      <Box
        role="group"
        aria-label="Filter by unlocked range"
        className="p-crypto-dashboard__quick-filter p-crypto-dashboard__unlock-filter"
      >
        <Typography className="p-crypto-dashboard__quick-filter-label">% Unlocked</Typography>
        <Box className="p-crypto-dashboard__unlock-range">
          <UnlockRangeSlider
            minimum={filterDraft.minUnlockFilter}
            maximum={filterDraft.maxUnlockFilter}
            onChange={(minimum, maximum) =>
              setFilterDraft((draft) => ({
                ...draft,
                minUnlockFilter: minimum,
                maxUnlockFilter: maximum
              }))
            }
          />
        </Box>
      </Box>
      <Box className="p-crypto-dashboard__filters-actions">
        <Button
          startIcon={<FilterAltOffRoundedIcon />}
          onClick={resetFilterDraft}
          disabled={!filterDraftActive}
        >
          Reset filters
        </Button>
        <Button onClick={applyFilterDraft} className="p-crypto-dashboard__filters-done">
          Apply
        </Button>
      </Box>
    </Box>
  );

  return (
    <Container maxWidth="lg" className="p-crypto-dashboard">
      <Box component="main" className="p-crypto-dashboard__main">
        <Stack spacing={3}>
          <Box className="p-crypto-dashboard__intro">
            <Box className="p-crypto-dashboard__intro-copy">
              <Typography variant="h1" sx={{ mt: 0.5, fontSize: { xs: 34, sm: 46 } }}>
                Binance Alpha Futures Radar
              </Typography>
              <Typography
                color="text.secondary"
                sx={{ mt: 1 }}
                className="p-crypto-dashboard__description"
              >
                Built to find coins that have multiplied in value, like $RAV, $LAB, and $BTW. They
                share a profile: Binance Alpha on BSC, listed on Futures but not Spot, with a total
                supply of 1B or 10B. Speculative research only; scams and rug pulls are possible.
              </Typography>
            </Box>
          </Box>

          <Box className="p-crypto-dashboard__list-heading">
            <Box className="p-crypto-dashboard__toolbar">
              <TextField
                type="text"
                label="Search"
                placeholder="Symbol or name"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                autoComplete="off"
                fullWidth
                className="p-crypto-dashboard__search"
                slotProps={{
                  htmlInput: {
                    'aria-label': 'Search by symbol or name',
                    role: 'searchbox',
                    className: 'p-crypto-dashboard__search-input'
                  },
                  input: {
                    className: 'p-crypto-dashboard__search-field',
                    startAdornment: (
                      <InputAdornment position="start">
                        <SearchRoundedIcon />
                      </InputAdornment>
                    ),
                    endAdornment: searchQuery ? (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label="Clear search"
                          edge="end"
                          onClick={() => setSearchQuery('')}
                        >
                          <CloseRoundedIcon />
                        </IconButton>
                      </InputAdornment>
                    ) : null
                  }
                }}
              />
              <Badge
                badgeContent={activeFilterCount}
                color="primary"
                invisible={activeFilterCount === 0}
                className="p-crypto-dashboard__filters-badge"
              >
                <Button
                  variant="outlined"
                  startIcon={<TuneRoundedIcon />}
                  aria-label={
                    activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'
                  }
                  aria-haspopup="dialog"
                  aria-expanded={filtersOpen}
                  onClick={(event) => {
                    const button = event.currentTarget;
                    if (!filtersOpen) {
                      setFilterDraft({ ...filterPreference });
                    }
                    setFiltersAnchor(filtersOpen ? null : button);
                  }}
                  className="p-crypto-dashboard__filters-toggle"
                >
                  Filters
                </Button>
              </Badge>
            </Box>
            <Box className="p-crypto-dashboard__list-status">
              <Stack
                direction="row"
                spacing={1.5}
                useFlexGap
                sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: { xs: 0.5, sm: 1.5 } }}
                className="p-crypto-dashboard__list-status-meta"
              >
                {tokens.length > 0 && (
                  <Typography variant="body2" className="p-crypto-dashboard__list-meta">
                    {filtersActive
                      ? `${sortedTokens.length} of ${visibleTokens.length} coins match`
                      : `${visibleTokens.length} coins match`}
                  </Typography>
                )}
                {hiddenMatchCount > 0 && (
                  <MuiLink
                    component={RouterLink}
                    to="/hidden"
                    variant="body2"
                    color="text.secondary"
                    className="p-crypto-dashboard__list-meta p-crypto-dashboard__hidden-count"
                  >
                    {hiddenMatchCount === 1 ? '1 coin hidden' : `${hiddenMatchCount} coins hidden`}
                  </MuiLink>
                )}
                {lastUpdated && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    className="p-crypto-dashboard__list-meta"
                  >
                    Updated{' '}
                    {lastUpdated.toLocaleTimeString('en-US', {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </Typography>
                )}
                {error && tokens.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Count unavailable
                  </Typography>
                )}
              </Stack>
            </Box>
          </Box>
          {isSmallScreen ? (
            <Drawer
              anchor="bottom"
              open={filtersOpen}
              onClose={closeFilters}
              slotProps={{ paper: { className: 'p-crypto-dashboard__filters-sheet' } }}
            >
              {filterPanel}
            </Drawer>
          ) : (
            <Popper
              open={filtersOpen}
              anchorEl={filtersAnchor}
              placement="bottom-end"
              className="p-crypto-dashboard__filters-popper"
            >
              <ClickAwayListener onClickAway={handleFiltersClickAway}>
                <Paper
                  elevation={8}
                  className="p-crypto-dashboard__filters-paper"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') closeFilters();
                  }}
                >
                  {filterPanel}
                </Paper>
              </ClickAwayListener>
            </Popper>
          )}

          <Box className="p-crypto-dashboard__list-panel">
            {error && (
              <Alert
                severity={tokens.length > 0 ? 'warning' : 'error'}
                className="p-crypto-dashboard__alert"
              >
                {error}
              </Alert>
            )}

            {loading && tokens.length === 0 ? (
              <Box className="p-crypto-dashboard__state">
                <CircularProgress size={28} />
                <Typography color="text.secondary">Loading Binance Alpha tokens…</Typography>
              </Box>
            ) : sortedTokens.length > 0 ? (
              <>
                <TokenTableSortControl sort={tableSort} />
                <MemoizedTokenTable
                  ariaLabel="Binance Alpha BSC tokens listed in futures but not spot"
                  rows={tableRows}
                  sort={tableSort}
                  onOpenMenu={openTokenMenu}
                />
              </>
            ) : tokens.length > 0 ? (
              <Box className="p-crypto-dashboard__state">
                <Typography variant="subtitle1">No matching tokens found</Typography>
                <Typography color="text.secondary">
                  No visible tokens match the selected filters.
                </Typography>
                {hiddenCoins.length > 0 && (
                  <Button component={RouterLink} to="/hidden" variant="outlined">
                    Manage hidden coins
                  </Button>
                )}
              </Box>
            ) : error ? null : (
              <Box className="p-crypto-dashboard__state">
                <Typography variant="subtitle1">No matching tokens found</Typography>
                <Typography color="text.secondary">
                  No active BSC Alpha tokens are currently available.
                </Typography>
              </Box>
            )}
          </Box>
          <TokenContextMenu
            token={
              contextMenu
                ? {
                    symbol: contextMenu.token.symbol,
                    iconUrl: contextMenu.token.iconUrl,
                    futuresSymbol: contextMenu.token.futuresSymbol,
                    coinMarketCapUrl: getCoinMarketCapUrl(contextMenu.token),
                    isWatchlisted: isWatchlisted(contextMenu.token.futuresSymbol),
                    isHidden: isHidden(contextMenu.token.futuresSymbol)
                  }
                : null
            }
            anchorPosition={
              contextMenu ? { top: contextMenu.mouseY, left: contextMenu.mouseX } : null
            }
            openChartInNewTab
            onClose={() => setContextMenu(null)}
            onToggleWatchlist={() => {
              if (contextMenu) {
                toggleWatchlist(contextMenu.token.futuresSymbol);
              }
            }}
            onToggleHidden={() => {
              if (contextMenu) {
                const symbol = contextMenu.token.futuresSymbol;
                if (isHidden(symbol)) {
                  unhideCoin(symbol);
                } else {
                  hideCoin(symbol);
                }
              }
            }}
            onContextMenuOverlay={handleContextMenuOnOverlay}
          />
          <WatchlistFeedback feedback={feedback} onClose={clearFeedback} />
          <WatchlistFeedback
            feedback={hiddenCoinsFeedback}
            context="home"
            onClose={clearHiddenCoinsFeedback}
          />
          {(filterPending || filterLoading !== null) && (
            <Dialog
              open
              slotProps={{
                paper: {
                  'aria-label': 'Filtering tokens',
                  'aria-labelledby': undefined
                }
              }}
            >
              <DialogContent className="p-crypto-dashboard__loading-dialog">
                <CircularProgress size={32} aria-label="Filtering tokens" />
              </DialogContent>
            </Dialog>
          )}
        </Stack>
      </Box>
    </Container>
  );
}
