document.addEventListener('DOMContentLoaded', () => {
    const signInForm = document.getElementById('sign-in-form');

    if (signInForm) {
  const loginIdField = document.getElementById('login-id');
  const passwordField = document.getElementById('password');
  const loginError = document.getElementById('login-error');

  signInForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const username = loginIdField ? loginIdField.value.trim() : '';
    const password = passwordField ? passwordField.value : '';

    if (loginError) loginError.textContent = '';

    try {
      const response = await fetch('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });

      const data = await response.json();

      if (response.ok && data.ok) {
        localStorage.setItem('username', data.username);
        window.location.href = 'dashboard.html';
      } else if (loginError) {
        loginError.textContent = data.message || 'Invalid credentials.';
      }
    } catch (err) {
      console.error('LOGIN FETCH ERROR:', err);
      if (loginError) loginError.textContent = 'Could not reach the server.';
    }
  });
}
    const displayName = document.querySelector('#display-name');
    const savedUsername = localStorage.getItem('username');

    if (displayName && savedUsername) {
        displayName.textContent = savedUsername;
    }

    function formatCurrency(amount) {
        return '$' + Number(amount).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    function setAccountDataUnavailable(message) {
        const savingsEl = document.getElementById('savings-balance');
        const checkingEl = document.getElementById('checking-balance');
        const errorEl = document.getElementById('account-data-error');

        if (savingsEl) savingsEl.textContent = 'Unavailable';
        if (checkingEl) checkingEl.textContent = 'Unavailable';

        document.querySelectorAll('[data-account-status-display]').forEach((statusEl) => {
            statusEl.textContent = 'Unverified';
            statusEl.dataset.status = 'Unverified';
        });

        if (errorEl) {
            errorEl.textContent = message;
            errorEl.hidden = false;
        }
    }

    async function loadUserData() {
        if (!savedUsername) {
            setAccountDataUnavailable('Sign in through the demo page to load account data.');
            return;
        }

        try {
            const response = await fetch('/users');
            if (!response.ok) {
                throw new Error(`User data request failed with HTTP ${response.status}`);
            }

            const users = await response.json();
            if (!Array.isArray(users)) {
                throw new Error('User data response must be an array.');
            }

            const currentUser = users.find(user =>
                user &&
                typeof user.username === 'string' &&
                user.username.trim().toLowerCase() === savedUsername.trim().toLowerCase()
            );

            if (!currentUser) {
                setAccountDataUnavailable('No account record matches this demo username.');
                return;
            }

            const savingsBalance = Number(currentUser.savingsBalance ?? currentUser.balance);
            const checkingBalance = Number(currentUser.checkingBalance);
            if (
                !Number.isFinite(savingsBalance) ||
                savingsBalance < 0 ||
                !Number.isFinite(checkingBalance) ||
                checkingBalance < 0
            ) {
                throw new Error('Account balance data is invalid.');
            }

            const savingsEl = document.getElementById('savings-balance');
            const checkingEl = document.getElementById('checking-balance');
            if (savingsEl) savingsEl.textContent = formatCurrency(savingsBalance);
            if (checkingEl) checkingEl.textContent = formatCurrency(checkingBalance);

            const statusLabels = new Map([
                ['active', 'Active'],
                ['frozen', 'Frozen'],
                ['under review', 'Under Review'],
                ['pending approval', 'Pending Approval']
            ]);
            const status = statusLabels.get(String(currentUser.status || '').trim().toLowerCase())
                || 'Unverified';

            document.querySelectorAll('[data-account-status-display]').forEach((statusEl) => {
                statusEl.textContent = status;
                statusEl.dataset.status = status;
            });

            const errorEl = document.getElementById('account-data-error');
            if (errorEl) {
                errorEl.textContent = '';
                errorEl.hidden = true;
            }
        } catch (error) {
            console.error('Error loading user data:', error);
            setAccountDataUnavailable('Account data could not be loaded. Please try again later.');
        }
    }

    if (document.getElementById('savings-balance') || document.getElementById('checking-balance')) {
        loadUserData();
    }

    const transferModal = document.getElementById('transfer-modal');
    const closeTransferModalButton = document.getElementById('close-transfer-modal');
    const transferModalTitle = document.getElementById('transfer-modal-title');
    const transferModalMessage = document.getElementById('transfer-modal-message');
    const defaultTransferModalTitle = transferModalTitle?.textContent || '';
    const defaultTransferModalMessage = transferModalMessage?.textContent || '';

    function showTransferModal(title = defaultTransferModalTitle, message = defaultTransferModalMessage) {
        if (!transferModal) return;
        if (transferModalTitle) transferModalTitle.textContent = title;
        if (transferModalMessage) transferModalMessage.textContent = message;
        transferModal.classList.add('active');
        transferModal.style.display = 'flex';
        transferModal.setAttribute('aria-hidden', 'false');
        closeTransferModalButton?.focus();
    }

    function hideTransferModal() {
        if (!transferModal) return;
        transferModal.classList.remove('active');
        transferModal.style.display = 'none';
        transferModal.setAttribute('aria-hidden', 'true');
    }

    closeTransferModalButton?.addEventListener('click', hideTransferModal);

    transferModal?.addEventListener('click', (event) => {
        if (event.target === transferModal) hideTransferModal();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && transferModal?.style.display === 'flex') {
            hideTransferModal();
        }
    });

    document.querySelectorAll(
        '[data-action="Transfer"], [data-action="transfer"], [data-action="Apple Pay"], [data-action="Pay a Bill"], .account-transfer-btn'
    ).forEach((button) => {
        button.addEventListener('click', (event) => {
            event.preventDefault();
            showTransferModal();
        });
    });

    const transferForm = document.getElementById('transfer-form');
    const transferSenderSelect = document.getElementById('transfer-from');
    const transferStatusRestrictions = new Map([
        ['Frozen', 'This transfer is blocked because the sender account is frozen. Contact your bank or J.P. Morgan to resolve this restriction.'],
        ['Under Review', 'This transfer is blocked because the sender account is under review. Transfers cannot proceed until the review is complete.'],
        ['Pending Approval', 'This transfer is blocked because the sender account is pending approval. Approval is required before funds can be sent.']
    ]);

    transferForm?.addEventListener('submit', (event) => {
        event.preventDefault();

        const senderAccountId = transferSenderSelect?.value;
        const senderStatusEl = senderAccountId
            ? document.querySelector(`[data-account-status-display="${senderAccountId}"]`)
            : null;
        const senderStatus = senderStatusEl?.dataset.status;

        if (senderStatus !== 'Active') {
            const restriction = transferStatusRestrictions.get(senderStatus)
                || 'This transfer is blocked because the sender account status could not be verified.';
            showTransferModal('Transfer blocked', restriction);
            return;
        }

        showTransferModal();
    });

    const dashboardView = document.getElementById('dashboard-view');
    const transferView = document.getElementById('transfer-view');
    const homeViewLink = document.querySelector('[data-home-view]');
    const transferViewLink = document.querySelector('[data-view-target="transfer-view"]');
    const submenuToggles = document.querySelectorAll('[data-submenu-toggle]');

    function closeSubmenus() {
        submenuToggles.forEach((toggle) => {
            const submenu = document.getElementById(toggle.dataset.submenuToggle);
            if (submenu) submenu.hidden = true;
            toggle.setAttribute('aria-expanded', 'false');
        });
    }

    function setCurrentView(isTransferView) {
        if (homeViewLink) {
            if (isTransferView) homeViewLink.removeAttribute('aria-current');
            else homeViewLink.setAttribute('aria-current', 'page');
        }
        if (transferViewLink) {
            if (isTransferView) transferViewLink.setAttribute('aria-current', 'page');
            else transferViewLink.removeAttribute('aria-current');
        }
    }

    homeViewLink?.addEventListener('click', (event) => {
        event.preventDefault();
        if (!dashboardView || !transferView) return;
        dashboardView.hidden = false;
        transferView.hidden = true;
        closeSubmenus();
        setCurrentView(false);
    });

    transferViewLink?.addEventListener('click', (event) => {
        event.preventDefault();
        if (!dashboardView || !transferView) return;
        dashboardView.hidden = true;
        transferView.hidden = false;
        closeSubmenus();
        setCurrentView(true);
    });

    submenuToggles.forEach((toggle) => {
        const submenu = document.getElementById(toggle.dataset.submenuToggle);
        if (!submenu) return;

        toggle.addEventListener('click', (event) => {
            event.preventDefault();
            const shouldOpen = submenu.hidden;
            closeSubmenus();
            if (shouldOpen) {
                submenu.hidden = false;
                toggle.setAttribute('aria-expanded', 'true');
            }
        });
    });
});
