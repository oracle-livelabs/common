"""One navigation shell for protected Admin pages and archived QA reports.

Archived source files stay immutable; only the served HTML receives the shell.
"""
import re

PAGES = (
    ('/admin/status-settings', 'Status settings', 'sliders'),
    ('/admin/review-process', 'Review process', 'clipboard'),
    ('/admin/inventory', 'Portfolio inventory', 'folder'),
    ('/admin/inventory/author-contributor-gaps', 'Missing contact', 'contact'),
    ('/admin/jenkins', 'Jenkins reports', 'chart'),
)
ASSETS = ('<link rel="stylesheet" href="/admin-assets/admin-shell.css?v=20261126-navigation-icons">'
          '<script defer src="/admin-assets/admin-shell.js?v=20261108"></script>')
REPORT_ASSETS = '<script defer src="/assets/js/table-bottom-controls.js?v=20261123-pagination-footer"></script>'

ICON_PATHS = {
    'sliders': '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    'clipboard': '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5V3h6v1.5M8 11h8M8 15h5"/><path d="m14 17 1.5 1.5L19 15"/>',
    'folder': '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 9h18"/>',
    'contact': '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2.5"/><path d="M5.5 17c.6-2 1.8-3 3.5-3s2.9 1 3.5 3M15 9h3M15 13h3M15 17h3"/>',
    'chart': '<path d="M4 19V5M4 19h16"/><path d="m7 14 3-3 3 2 5-6"/><circle cx="18" cy="7" r="1"/>',
    'back': '<path d="M19 12H5M11 18l-6-6 6-6"/>',
    'signout': '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/>',
}


def icon(name):
    return f'<svg class="analytics-nav-icon" viewBox="0 0 24 24" aria-hidden="true">{ICON_PATHS[name]}</svg>'


def navigation(route, *, role='admin'):
    pages = PAGES
    current_page = max((url for url, _label, _icon in pages if route == url or route.startswith(url + '/')), key=len, default=None)
    links = ''.join(f'<a href="{url}"' + (' aria-current="page"' if current_page == url else '')
                    + f'>{icon(icon_name)}<span>{label}</span></a>' for url, label, icon_name in pages)
    workspace = 'Administration'
    return (f'<aside class="rail analytics-rail"><div class="analytics-brand">'
            '<img src="/assets/images/oracle-logo-white.svg" alt="Oracle"><span>LiveLabs Analytics</span></div>'
            f'<details class="analytics-navigation" open><summary>{workspace}</summary>'
            f'<div class="analytics-nav-content"><p class="analytics-nav-label">{workspace}</p>'
            f'<nav class="analytics-nav" aria-label="Admin pages">{links}</nav>'
            '<div class="analytics-nav-footer"><a class="analytics-back" href="/dashboard/#overview">' + icon('back') + '<span>Back to dashboard</span></a>'
            '<button type="button" class="analytics-signout">' + icon('signout') + '<span>Sign out</span></button>'
            '<p class="analytics-nav-status" role="status"></p></div></div></details></aside>')


def admin_page(html, route, *, role='admin'):
    html = html.replace('<!-- ADMIN_NAV -->', navigation(route, role=role))
    return html.replace('</head>', ASSETS + '</head>', 1)


def report_page(html, *, role='admin'):
    """Keep renderer scripts, IDs and relative report links intact."""
    html = html.replace('href="/admin-assets/jenkins-report-theme.css"',
                        'href="/admin-assets/jenkins-report-theme.css?v=20261125-footer-pagination"')
    html = html.replace('</head>', ASSETS + REPORT_ASSETS + '</head>', 1)
    # The shared sidebar owns Admin navigation; report-specific links stay local.
    html = re.sub(r'<a\b[^>]*href="/admin/dashboard-management"[^>]*>Analytics Admin</a>', '', html)
    html = html.replace('<h1>LiveLabs QA Summary</h1>', '<h1>Jenkins reports</h1>')
    html = html.replace('<h1>Retest List</h1>', '<h1>Jenkins retest list</h1>')
    html = html.replace('<div class="page-title">', '<div class="page-title"><p class="analytics-report-eyebrow">Administration</p>', 1)
    notice = re.search(r'<div class="analytics-archive-notice">[\s\S]*?</div>', html)
    if notice:
        html = html[:notice.start()] + html[notice.end():]
        html = html.replace('</header>', '</header>' + notice.group(), 1)
    html = re.sub(r'(<body\b[^>]*>)', lambda match: match[0] + '<div class="analytics-shell-layout analytics-report-layout">'
                  + navigation('/admin/jenkins', role=role) + '<div class="analytics-report-content">', html, count=1)
    return html.replace('</body>', '</div></div></body>', 1)
