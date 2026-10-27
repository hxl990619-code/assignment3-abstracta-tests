"""Shared UI helpers and explicit, serializable test oracles.

Imports needed only for browser control are lazy so ``--list`` and the offline
oracle checks work without Selenium, Chrome or a network connection.
"""
from contextlib import contextmanager
from dataclasses import dataclass
from decimal import Decimal
import re
from typing import Callable

BASE_URL = 'https://opencart.abstracta.us/index.php?route='
TIMEOUT = 25
PRODUCT_HEADING = '#product-product #content .col-sm-4 h1'
PRODUCT_PRICE = '#product-product #content .col-sm-4 ul.list-unstyled h2'
PRODUCT_METADATA = '#product-product #content .col-sm-4 > ul.list-unstyled > li'
PRODUCT_ID_FIELD = '#product input[type="hidden"][name="product_id"]'
PRODUCT_ADD = '#product #button-cart'
PRODUCT_QUANTITY = '#product #input-quantity' 


@dataclass
class Case:
    id: str
    function_id: str
    member: str
    title: str
    inputs: str
    expected: str
    steps: list[str]
    run: Callable


class CheckFailure(AssertionError):
    """A target output violates the oracle; preserve its measured observations."""
    def __init__(self, message, actual):
        super().__init__(message)
        self.actual = actual


class FixtureError(RuntimeError):
    """The target operation could not be tested because its fixture failed."""
    def __init__(self, message, actual):
        super().__init__(message)
        self.actual = actual


def require(condition, message, actual):
    # Explicit checks remain active under ``python -O``.
    if not condition:
        raise CheckFailure(message, actual)


@contextmanager
def fixture(label, actual):
    try:
        yield
    except Exception as exc:
        observations = dict(actual)
        if hasattr(exc, 'actual'):
            observations['fixture_failure'] = exc.actual
        raise FixtureError(f'{label}: {type(exc).__name__}: {exc}', observations) from exc


def money(text):
    """Parse one USD display amount, never a tax/old-price combination.

    Accept ungrouped digits or correctly grouped thousands, exactly two decimal
    places and an optional minus sign (for a displayed discount).
    """
    match = re.fullmatch(r'\s*(-?)\$((?:\d+|[1-9]\d{0,2}(?:,\d{3})+)\.\d{2})\s*', text)
    if not match:
        raise ValueError(f'Unrecognised displayed USD amount: {text!r}')
    return Decimal(match.group(1) + match.group(2).replace(',', ''))


def current_price(text):
    """Read a standard OpenCart current-price line, excluding Ex Tax text.

    The caller selects .price-new when a sale price is present; combining the
    old and new price in this helper is deliberately rejected by money().
    """
    line = text.strip().splitlines()[0].strip() if text.strip() else ''
    line = line.split('Ex Tax:', 1)[0].strip()
    return money(line)


def wait_page(driver, css='#content'):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.ui import WebDriverWait
    from selenium.webdriver.support import expected_conditions as EC
    return WebDriverWait(driver, TIMEOUT).until(
        EC.visibility_of_element_located((By.CSS_SELECTOR, css)))


def open_route(driver, route):
    driver.get(BASE_URL + route)
    return wait_page(driver)


def visible(driver, css):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.ui import WebDriverWait
    def first_visible(d):
        return next((e for e in d.find_elements(By.CSS_SELECTOR, css)
                     if e.is_displayed()), False)
    return WebDriverWait(driver, TIMEOUT).until(first_visible)


def click(driver, css):
    from selenium.webdriver.support.ui import WebDriverWait
    # Re-resolve until a displayed, enabled element is present. This avoids
    # retaining an element across a reactive UI update before the click.
    element = WebDriverWait(driver, TIMEOUT).until(
        lambda d: next((e for e in d.find_elements('css selector', css)
                        if e.is_displayed() and e.is_enabled()), False))
    element.click()


def fill(driver, css, value):
    element = visible(driver, css)
    element.clear()
    element.send_keys(str(value))


def content_text(driver):
    return visible(driver, '#content').text
