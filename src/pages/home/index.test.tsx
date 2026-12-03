import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Suspense, type ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BscAlphaToken } from '@/services/binance-alpha';

const fetchBscAlphaTokensMock = vi.hoisted(() => vi.fn());
const tableRenderGate = vi.hoisted(() => ({ promise: null as Promise<void> | null }));

vi.mock('@/services/binance-alpha', () => ({
  fetchBscAlphaTokens: fetchBscAlphaTokensMock
}));

vi.mock('@/components/organisms/token-table', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/organisms/token-table')>();
  return {
    ...actual,
    TokenTable: (props: ComponentProps<typeof actual.TokenTable>) => {
      if (tableRenderGate.promise) throw tableRenderGate.promise;
      return <actual.TokenTable {...props} />;
    }
  };
});

import { HomePage } from './index';

const FILTER_PREFERENCE_STORAGE_KEY = 'crypto-dashboard:filter-preference';

const tokens: BscAlphaToken[] = [
  {
    tokenId: 'alpha',
    name: 'Alpha Token',
    symbol: 'ALPHA',
    futuresSymbol: 'ALPHAUSDT',
    contractAddress: '0xalpha',
    liquidity: 100_000,
    cmcSlug: 'alpha-token',
    iconUrl: null,
    price: 0.1,
    marketCap: 100,
    fdv: 500,
    circulatingSupply: 200,
    totalSupply: 1_000_000_000,
    unlockedPercent: 20
  },
  {
    tokenId: 'beta',
    name: 'Beta Token',
    symbol: 'BETA',
    futuresSymbol: 'BETAUSDT',
    contractAddress: '0xbeta',
    liquidity: 200_000,
    cmcSlug: 'beta-token',
    iconUrl: null,
    price: 0.2,
    marketCap: 200,
    fdv: 2_000,
    circulatingSupply: 3_500,
    totalSupply: 10_000_000_000,
    unlockedPercent: 35
  }
];

function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>
  );
}

function getVisibleSymbols(): string[] {
  return Array.from(
    screen.getByRole('table').querySelectorAll<HTMLTableRowElement>('tbody tr[data-futures-symbol]')
  ).map((row) => row.dataset.futuresSymbol ?? '');
}

async function waitForFiltering() {
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Filtering tokens', hidden: true })).toBeNull();
    // MUI clears the modal's aria-hidden on the page a moment after the dialog unmounts.
    expect(document.querySelector('body > [aria-hidden="true"]')).toBeNull();
  });
}

function openFilters() {
  if (!screen.queryByRole('dialog', { name: 'Filters' })) {
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
  }
}

async function applyFilters() {
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  await waitForFiltering();
}

describe('Home page', () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchBscAlphaTokensMock.mockReset();
  });

  it('keeps the filter loading dialog visible for at least 600 ms', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();
    await screen.findByRole('table');
    openFilters();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: '1B'
      })
    );

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(screen.getByRole('dialog', { name: 'Filtering tokens' })).toBeVisible();
      act(() => vi.advanceTimersByTime(599));
      expect(screen.getByRole('dialog', { name: 'Filtering tokens' })).toBeVisible();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();
      expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds supply choices until Apply and shows the loading dialog while results render', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    render(
      <MemoryRouter>
        <Suspense fallback="Loading results">
          <HomePage />
        </Suspense>
      </MemoryRouter>
    );
    await screen.findByRole('table');
    openFilters();

    const oneB = within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole(
      'button',
      { name: '1B' }
    );
    fireEvent.click(oneB);
    expect(oneB).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);

    let resolveRender = () => {};
    tableRenderGate.promise = new Promise<void>((resolve) => {
      resolveRender = resolve;
    });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      const dialog = screen.getByRole('dialog', { name: 'Filtering tokens' });
      expect(within(dialog).getByRole('progressbar', { name: 'Filtering tokens' })).toBeVisible();
      expect(dialog.textContent).toBe('');
      expect(
        screen
          .getByRole('table', { hidden: true })
          .querySelectorAll('tbody tr[data-futures-symbol]')
      ).toHaveLength(2);

      act(() => vi.advanceTimersByTime(600));
      expect(screen.getByRole('dialog', { name: 'Filtering tokens' })).toBeVisible();
      tableRenderGate.promise = null;
      await act(async () => resolveRender());
      expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();
      expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);
    } finally {
      tableRenderGate.promise = null;
      resolveRender();
      vi.useRealTimers();
    }
  });

  it('applies unlock changes and a reset only when Apply is pressed', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    render(
      <MemoryRouter>
        <Suspense fallback="Loading results">
          <HomePage />
        </Suspense>
      </MemoryRouter>
    );
    await screen.findByRole('table');

    let resolveRender = () => {};
    function holdTable() {
      tableRenderGate.promise = new Promise<void>((resolve) => {
        resolveRender = resolve;
      });
    }

    try {
      openFilters();
      fireEvent.keyDown(screen.getByRole('slider', { name: 'Minimum unlock' }), {
        key: 'ArrowRight'
      });
      expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('5');
      expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();

      holdTable();
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(screen.getByRole('dialog', { name: 'Filtering tokens' })).toBeVisible();
      tableRenderGate.promise = null;
      await act(async () => resolveRender());
      await waitForFiltering();
      openFilters();
      expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('5');

      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('0');
      expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();

      holdTable();
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      expect(screen.getByRole('dialog', { name: 'Filtering tokens' })).toBeVisible();
      tableRenderGate.promise = null;
      await act(async () => resolveRender());
      await waitForFiltering();
      openFilters();
      expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('0');
    } finally {
      tableRenderGate.promise = null;
      resolveRender();
    }
  });

  it('sorts tokens, filters supply, and toggles the sort direction', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table', {
      name: /listed in futures but not spot/i
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Binance Alpha Futures Radar' })
    ).toBeVisible();
    expect(
      screen.getByText(
        /Built to find coins that have multiplied in value, like \$RAV, \$LAB, and \$BTW/
      )
    ).toBeInTheDocument();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);
    expect(screen.getByText('2 coins match')).toBeInTheDocument();

    const listStatus = screen
      .getByText('2 coins match')
      .closest('.p-crypto-dashboard__list-status');
    expect(listStatus).toContainElement(screen.getByText(/Updated/));
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'MC' }));
    expect(getVisibleSymbols()).toEqual(['BETAUSDT', 'ALPHAUSDT']);
    expect(window.localStorage.getItem('crypto-dashboard:sort-preference')).toBe('marketCap:desc');

    const supplyGroup = () => within(screen.getByRole('group', { name: 'Filter by total supply' }));
    openFilters();
    fireEvent.click(supplyGroup().getByRole('button', { name: '1B' }));
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);
    expect(screen.getByText('1 of 2 coins match')).toBeInTheDocument();

    openFilters();
    fireEvent.change(screen.getByRole('slider', { name: 'Maximum unlock' }), {
      target: { value: '20' }
    });
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);

    openFilters();
    fireEvent.click(supplyGroup().getByRole('button', { name: 'All' }));
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);
  });

  it('filters tokens with a 100B total supply', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue([
      ...tokens,
      {
        ...tokens[0],
        tokenId: 'gamma',
        symbol: 'GAMMA',
        futuresSymbol: 'GAMMAUSDT',
        totalSupply: 100_000_000_000
      }
    ]);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    const supplyGroup = screen.getByRole('group', { name: 'Filter by total supply' });
    fireEvent.click(within(supplyGroup).getByRole('button', { name: '100B' }));
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['GAMMAUSDT']);
    expect(screen.getByText('1 of 3 coins match')).toBeInTheDocument();
  });

  it('searches tokens by symbol or full name and clears the search', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    const search = screen.getByRole('searchbox', { name: 'Search by symbol or name' });

    fireEvent.change(search, { target: { value: 'bet' } });
    await waitFor(() => expect(getVisibleSymbols()).toEqual(['BETAUSDT']));
    expect(screen.getByText('1 of 2 coins match')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '  alpha token ' } });
    await waitFor(() => expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']));

    fireEvent.change(search, { target: { value: 'nothing' } });
    expect(await screen.findByText('No visible tokens match the selected filters.')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    await waitFor(() => expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']));
  });

  it('counts applied filters and keeps the search when filters are reset', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    const search = screen.getByRole('searchbox', { name: 'Search by symbol or name' });
    fireEvent.change(search, { target: { value: 'beta' } });
    await waitFor(() => expect(getVisibleSymbols()).toEqual(['BETAUSDT']));

    openFilters();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: '10B'
      })
    );
    fireEvent.change(screen.getByRole('slider', { name: 'Maximum unlock' }), {
      target: { value: '90' }
    });
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    await applyFilters();
    expect(screen.getByRole('button', { name: 'Filters, 2 active' })).toBeInTheDocument();

    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeDisabled();
    await applyFilters();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(search).toHaveValue('beta');
    expect(getVisibleSymbols()).toEqual(['BETAUSDT']);
  });

  it('discards unapplied choices when the panel is closed or dismissed with Escape', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument();
    const supplyGroup = () => within(screen.getByRole('group', { name: 'Filter by total supply' }));

    openFilters();
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    fireEvent.click(supplyGroup().getByRole('button', { name: '1B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close filters' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument()
    );
    expect(screen.queryByRole('dialog', { name: 'Filtering tokens' })).not.toBeInTheDocument();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);

    openFilters();
    expect(supplyGroup().getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(supplyGroup().getByRole('button', { name: '10B' }));
    fireEvent.keyDown(screen.getByRole('group', { name: 'Filter by total supply' }), {
      key: 'Escape'
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument()
    );

    openFilters();
    expect(supplyGroup().getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);
  });

  it('filters by minimum unlock and combines it with the maximum unlock', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue([
      {
        ...tokens[0],
        tokenId: 'unlock-zero',
        symbol: 'ZERO',
        futuresSymbol: 'ZEROUSDT',
        marketCap: 0,
        unlockedPercent: 0
      },
      {
        ...tokens[1],
        tokenId: 'unlock-below-minimum',
        symbol: 'BELOW',
        futuresSymbol: 'BELOWUSDT',
        marketCap: 1,
        unlockedPercent: 19.99
      },
      {
        ...tokens[0],
        tokenId: 'unlock-minimum',
        symbol: 'MIN',
        futuresSymbol: 'MINUSDT',
        marketCap: 2,
        unlockedPercent: 20
      },
      {
        ...tokens[1],
        tokenId: 'unlock-thirty',
        symbol: 'THIRTY',
        futuresSymbol: 'THIRTYUSDT',
        marketCap: 3,
        unlockedPercent: 30
      },
      {
        ...tokens[1],
        tokenId: 'unlock-max',
        symbol: 'MAX',
        futuresSymbol: 'MAXUSDT',
        marketCap: 4,
        unlockedPercent: 100
      }
    ]);
    renderHome();

    await screen.findByRole('table');
    expect(getVisibleSymbols()).toHaveLength(5);

    openFilters();
    expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('0');
    fireEvent.change(screen.getByRole('slider', { name: 'Minimum unlock' }), {
      target: { value: '20' }
    });
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['MINUSDT', 'THIRTYUSDT', 'MAXUSDT']);
    expect(screen.getByText('3 of 5 coins match')).toBeInTheDocument();

    openFilters();
    expect(screen.getByRole('slider', { name: 'Maximum unlock' })).toHaveValue('100');
    fireEvent.change(screen.getByRole('slider', { name: 'Maximum unlock' }), {
      target: { value: '20' }
    });
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['MINUSDT']);

    openFilters();
    expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('20');
    expect(screen.getByRole('slider', { name: 'Maximum unlock' })).toHaveValue('20');
  });

  it('keeps slider bounds valid and allows an equal minimum and maximum', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    let minUnlock = screen.getByRole('slider', { name: 'Minimum unlock' });
    let maxUnlock = screen.getByRole('slider', { name: 'Maximum unlock' });
    fireEvent.change(maxUnlock, { target: { value: '20' } });
    fireEvent.change(minUnlock, { target: { value: '30' } });
    expect(minUnlock).toHaveValue('20');
    expect(maxUnlock).toHaveValue('20');
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);

    openFilters();
    minUnlock = screen.getByRole('slider', { name: 'Minimum unlock' });
    maxUnlock = screen.getByRole('slider', { name: 'Maximum unlock' });
    fireEvent.change(minUnlock, { target: { value: '0' } });
    fireEvent.change(maxUnlock, { target: { value: '0' } });
    expect(maxUnlock).toHaveValue('5');
    fireEvent.change(maxUnlock, { target: { value: '100' } });
    fireEvent.change(minUnlock, { target: { value: '100' } });
    expect(minUnlock).toHaveValue('95');
  });

  it('declares a 5% step so dragging snaps the unlock handles', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveAttribute('step', '5');
    expect(screen.getByRole('slider', { name: 'Maximum unlock' })).toHaveAttribute('step', '5');
  });

  it('moves unlock limits in 5% steps with the keyboard', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    const minUnlock = screen.getByRole('slider', { name: 'Minimum unlock' });
    const maxUnlock = screen.getByRole('slider', { name: 'Maximum unlock' });
    fireEvent.keyDown(minUnlock, { key: 'ArrowRight' });
    fireEvent.keyDown(maxUnlock, { key: 'ArrowLeft' });
    expect(minUnlock).toHaveValue('5');
    expect(maxUnlock).toHaveValue('95');
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);
  });

  it('shows only the selected unlock endpoint values as they change', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    const unlockGroup = within(screen.getByRole('group', { name: 'Filter by unlocked range' }));
    const selectedClass = 'p-crypto-dashboard__unlock-mark-value--selected';
    expect(unlockGroup.getByText('0')).toHaveClass(selectedClass);
    expect(unlockGroup.getByText('100')).toHaveClass(selectedClass);
    expect(unlockGroup.queryByText('5')).not.toBeInTheDocument();
    expect(unlockGroup.queryByText('50')).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('slider', { name: 'Minimum unlock' }), {
      key: 'ArrowRight'
    });
    expect(unlockGroup.queryByText('0')).not.toBeInTheDocument();
    expect(unlockGroup.getByText('5')).toHaveClass(selectedClass);
    expect(unlockGroup.getByText('100')).toHaveClass(selectedClass);
  });

  it('saves and restores total supply and unlock filters', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    const { unmount } = renderHome();

    await screen.findByRole('table');
    openFilters();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: '1B'
      })
    );
    fireEvent.change(screen.getByRole('slider', { name: 'Minimum unlock' }), {
      target: { value: '20' }
    });
    fireEvent.change(screen.getByRole('slider', { name: 'Maximum unlock' }), {
      target: { value: '30' }
    });
    await applyFilters();

    const savedPreference = {
      totalSupplyFilters: [1_000_000_000],
      minUnlockFilter: 20,
      maxUnlockFilter: 30
    };
    await waitFor(() => {
      expect(window.localStorage.getItem(FILTER_PREFERENCE_STORAGE_KEY)).toBe(
        JSON.stringify(savedPreference)
      );
    });

    unmount();
    renderHome();
    await screen.findByRole('table');
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT']);

    openFilters();
    expect(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: '1B'
      })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('20');
    expect(screen.getByRole('slider', { name: 'Maximum unlock' })).toHaveValue('30');
  });

  it('resets all filters and persists the default filter preferences', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    openFilters();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: '1B'
      })
    );
    fireEvent.change(screen.getByRole('slider', { name: 'Minimum unlock' }), {
      target: { value: '20' }
    });
    await applyFilters();

    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    await applyFilters();
    expect(getVisibleSymbols()).toEqual(['ALPHAUSDT', 'BETAUSDT']);

    openFilters();
    expect(
      within(screen.getByRole('group', { name: 'Filter by total supply' })).getByRole('button', {
        name: 'All'
      })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('slider', { name: 'Minimum unlock' })).toHaveValue('0');
    expect(screen.getByRole('slider', { name: 'Maximum unlock' })).toHaveValue('100');
    await waitFor(() => {
      expect(window.localStorage.getItem(FILTER_PREFERENCE_STORAGE_KEY)).toBe(
        JSON.stringify({
          totalSupplyFilters: [],
          minUnlockFilter: 0,
          maxUnlockFilter: 100
        })
      );
    });
  });

  it('restores saved sorting', async () => {
    window.localStorage.setItem('crypto-dashboard:sort-preference', 'fdv:desc');
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    expect(getVisibleSymbols()).toEqual(['BETAUSDT', 'ALPHAUSDT']);
    expect(fetchBscAlphaTokensMock).toHaveBeenCalledTimes(1);
  });

  it('opens the row context menu on right-click and adds then removes a watchlist entry', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    const alphaRow = screen.getByRole('row', { name: 'Open ALPHAUSDT actions menu' });
    fireEvent.contextMenu(alphaRow, { clientX: 120, clientY: 180 });

    fireEvent.click(await screen.findByRole('menuitem', { name: 'Add to watchlist' }));
    expect(screen.getByRole('dialog', { name: 'Added to watchlist' })).toBeVisible();
    await waitFor(() => {
      expect(window.localStorage.getItem('crypto-dashboard:watchlist')).toBe('["ALPHAUSDT"]');
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), {
      timeout: 2500
    });
    fireEvent.contextMenu(alphaRow, { clientX: 120, clientY: 180 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from watchlist' }));
    expect(screen.getByRole('dialog', { name: 'Removed from watchlist' })).toBeVisible();
    await waitFor(() => {
      expect(window.localStorage.getItem('crypto-dashboard:watchlist')).toBe('[]');
    });
  });

  it('hides a coin from Home and saves it for the hidden coins route', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    const alphaRow = screen.getByRole('row', { name: 'Open ALPHAUSDT actions menu' });
    fireEvent.contextMenu(alphaRow, { clientX: 120, clientY: 180 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide from home' }));
    expect(screen.getByRole('dialog', { name: 'Hidden from Home' })).toBeVisible();

    expect(window.localStorage.getItem('crypto-dashboard:hidden-coins')).toBe('["ALPHAUSDT"]');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), {
      timeout: 2500
    });
    expect(
      screen.queryByRole('row', { name: 'Open ALPHAUSDT actions menu' })
    ).not.toBeInTheDocument();
    expect(getVisibleSymbols()).toEqual(['BETAUSDT']);
    expect(screen.getByRole('link', { name: '1 coin hidden' })).toHaveAttribute('href', '/hidden');
  });

  it('does not show a hidden count when no coins are hidden', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue(tokens);
    renderHome();

    await screen.findByRole('table');
    expect(screen.queryByRole('link', { name: /hidden/ })).not.toBeInTheDocument();
  });

  it('shows API failures and clears the loading state instead of leaving a blank page', async () => {
    fetchBscAlphaTokensMock.mockRejectedValue(new Error('Binance API returned HTTP 503.'));
    renderHome();

    expect(await screen.findByText('Binance API returned HTTP 503.')).toBeInTheDocument();
    expect(screen.getByText('Count unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Loading Binance Alpha tokens…')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Binance API returned HTTP 503.');
  });

  it('shows an explicit empty state when the API returns no eligible tokens', async () => {
    fetchBscAlphaTokensMock.mockResolvedValue([]);
    renderHome();

    expect(await screen.findByText('No matching tokens found')).toBeInTheDocument();
    expect(
      screen.getByText('No active BSC Alpha tokens are currently available.')
    ).toBeInTheDocument();
  });
});
