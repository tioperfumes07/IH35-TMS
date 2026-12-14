"""Contact Match Engine source runners, in the order the engine runs them (design section 5)."""
from . import owner_data, own_site, exact_email_search, name_place_search, tenant_pages, registry, linkedin

# One runner per method name of contact-match.rules.ts METHODS, same order.
RUNNERS = {
    "owner_data": owner_data.run,
    "own_site": own_site.run,
    "exact_email_search": exact_email_search.run,
    "name_place_search": name_place_search.run,
    "tenant_pages": tenant_pages.run,
    "registry": registry.run,
    "linkedin": linkedin.run,
}
