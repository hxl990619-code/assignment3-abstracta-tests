"""Member B: cart addition, quantity updates and removal (nine scenarios)."""
from decimal import Decimal
from functools import partial
from urllib.parse import parse_qs, urlparse

from common import (Case, TIMEOUT, PRODUCT_ADD, PRODUCT_HEADING, PRODUCT_PRICE,
                    PRODUCT_QUANTITY, click, content_text, current_price, fill,
                    fixture, money, open_route, require, visible)

PRODUCTS = {'40': 'iPhone', '41': 'iMac'}
EXPECTED_PRODUCT_IDS = {name: product_id for product_id, name in PRODUCTS.items()}
QUANTITY = "#checkout-cart input[name^='quantity[']"
CART_TOTAL_ROWS = '#checkout-cart #content .col-sm-4.col-sm-offset-8 > table.table tr'
# Standard OpenCart initializes tooltip title into data-original-title. The
# row's structural submit/danger controls avoid timing-dependent title text.
UPDATE_BUTTON = 'button[type="submit"]'
REMOVE_BUTTON = 'button.btn-danger'


def add_product(driver, product_id='40', quantity=1):
    """Use the product UI; retain its price for a cross-page comparison."""
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.ui import WebDriverWait
    open_route(driver, f'product/product&product_id={product_id}')
    quote = {'product_id': product_id,
             'name': visible(driver, PRODUCT_HEADING).text.strip(),
             'unit_price': str(current_price(visible(driver, PRODUCT_PRICE).text)),
             'requested_quantity': quantity}
    require(quote['name'] == PRODUCTS[product_id], 'Unexpected product while preparing addition', quote)
    fill(driver, PRODUCT_QUANTITY, quantity)
    click(driver, PRODUCT_ADD)
    WebDriverWait(driver, TIMEOUT).until(
        lambda d: 'Success: You have added' in d.find_element(By.TAG_NAME, 'body').text)
    return quote


def cart_rows(driver):
    """Read actual persisted cart rows, including identity and monetary values."""
    from selenium.webdriver.common.by import By
    result = []
    for quantity in driver.find_elements(By.CSS_SELECTOR, QUANTITY):
        if not quantity.is_displayed():
            continue
        row = quantity.find_element(By.XPATH, './ancestor::tr')
        cells = row.find_elements(By.TAG_NAME, 'td')
        link = cells[1].find_element(By.CSS_SELECTOR, 'a')
        result.append({'product_id': parse_qs(urlparse(link.get_attribute('href')).query).get('product_id', [''])[0],
                       'name': link.text.strip(), 'model': cells[2].text.strip(),
                       'product_cell_text': cells[1].text.strip(),
                       'stock_warning_marker': '***' in cells[1].text,
                       'quantity': int(quantity.get_attribute('value')),
                       'unit_price': str(money(cells[4].text)),
                       'line_total': str(money(cells[5].text))})
    return result


def cart_snapshot(driver):
    from selenium.webdriver.common.by import By
    totals = []
    # Scope to the main cart summary, excluding the header's hidden mini-cart.
    for row in driver.find_elements(By.CSS_SELECTOR, CART_TOTAL_ROWS):
        cells = row.find_elements(By.TAG_NAME, 'td')
        if row.is_displayed() and len(cells) == 2:
            totals.append({'label': cells[0].text.strip().rstrip(':'),
                           'amount': str(money(cells[1].text))})
    alerts = [element.text.strip() for element in driver.find_elements(
        By.CSS_SELECTOR, '#checkout-cart .alert') if element.is_displayed()]
    return {'cart_rows': cart_rows(driver), 'totals': totals,
            'cart_heading': visible(driver, '#content h1').text.strip(),
            'cart_alerts': alerts, 'cart_summary': content_text(driver)}


def assert_cart(snapshot, expected, actual, baseline=None):
    """Check arithmetic, summary totals and the stability of retained items.

    For the selected unadjusted cart, displayed row prices include tax while Sub-Total excludes tax;
    therefore line totals are compared to Total, never directly to Sub-Total.
    """
    rows = snapshot['cart_rows']
    quantities = {row['name']: row['quantity'] for row in rows}
    require(len(rows) == len(expected), 'Unexpected cart row count', actual)
    require(quantities == expected, f'Expected cart quantities {expected}', actual)
    for row in rows:
        require(bool(row['product_id']) and bool(row['model']), 'Cart identity or model missing', actual)
        require(row['product_id'] == EXPECTED_PRODUCT_IDS.get(row['name']),
                'Cart product identity does not match the selected fixture name', actual)
        require(Decimal(row['unit_price']) > 0, 'Cart unit price must be positive', actual)
        require(Decimal(row['line_total']) == Decimal(row['unit_price']) * row['quantity'],
                'Line total differs from unit price multiplied by quantity', actual)
    if baseline is not None:
        originals = {row['name']: row for row in baseline['cart_rows']}
        for row in rows:
            old = originals.get(row['name'])
            require(old is not None, 'Unexpected new product after cart operation', actual)
            require(all(row[k] == old[k] for k in ('product_id', 'model', 'unit_price')),
                    'Retained product identity, model or unit price changed', actual)
    if not rows:
        require('Your shopping cart is empty!' in snapshot['cart_summary'],
                'No explicit empty-cart message', actual)
        return  # Empty state has no main-cart monetary summary on this theme.
    totals = snapshot['totals']
    total_values = [Decimal(t['amount']) for t in totals if t['label'] == 'Total']
    subtotals = [Decimal(t['amount']) for t in totals if t['label'] == 'Sub-Total']
    require(len(total_values) == 1 and len(subtotals) == 1,
            'Main cart must show exactly one Sub-Total and Total', actual)
    total = total_values[0]
    require(sum((Decimal(row['line_total']) for row in rows), Decimal('0')) == total,
            'Cart Total differs from the sum of displayed gross line totals', actual)
    require(sum((Decimal(t['amount']) for t in totals if t['label'] != 'Total'), Decimal('0')) == total,
            'Sub-Total plus displayed taxes/adjustments differs from Total', actual)


def add_scenario(driver, additions, expected):
    """TC04: validate addition, merging, cross-page price and cart totals."""
    actual = {'additions': additions, 'product_quotes': []}
    with fixture('F4 requires an empty fresh cart', actual):
        open_route(driver, 'checkout/cart')
        actual['initial'] = cart_snapshot(driver)
        assert_cart(actual['initial'], {}, actual)
    for product_id, quantity in additions:
        actual['product_quotes'].append(add_product(driver, product_id, quantity))
    open_route(driver, 'checkout/cart')
    actual['after'] = cart_snapshot(driver)
    assert_cart(actual['after'], expected, actual)
    prices = {row['product_id']: row['unit_price'] for row in actual['after']['cart_rows']}
    for quote in actual['product_quotes']:
        require(prices.get(quote['product_id']) == quote['unit_price'],
                'Cart unit price differs from the product-page price', actual)
    return actual


def update_scenario(driver, initial, updated):
    """TC05: update through the row button and check server persistence."""
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait
    actual = {'requested_quantity': updated}
    with fixture('F5 precondition before update', actual):
        actual['product_quote'] = add_product(driver, quantity=initial)
        open_route(driver, 'checkout/cart')
        actual['before'] = cart_snapshot(driver)
        assert_cart(actual['before'], {'iPhone': initial}, actual)
    quantity = visible(driver, QUANTITY)
    row = quantity.find_element(By.XPATH, './ancestor::tr')
    quantity.clear()
    quantity.send_keys(str(updated))
    row.find_element(By.CSS_SELECTOR, UPDATE_BUTTON).click()
    WebDriverWait(driver, TIMEOUT).until(EC.staleness_of(quantity))
    visible(driver, '#content')
    actual['after'] = cart_snapshot(driver)
    expected = {'iPhone': updated} if updated else {}
    assert_cart(actual['after'], expected, actual, baseline=actual['before'])
    driver.refresh()
    visible(driver, '#content')
    actual['after_refresh'] = cart_snapshot(driver)
    assert_cart(actual['after_refresh'], expected, actual, baseline=actual['before'])
    return actual


def remove_product(driver, name, actual):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support import expected_conditions as EC
    from selenium.webdriver.support.ui import WebDriverWait
    for quantity in driver.find_elements(By.CSS_SELECTOR, QUANTITY):
        if not quantity.is_displayed():
            continue
        row = quantity.find_element(By.XPATH, './ancestor::tr')
        if row.find_elements(By.TAG_NAME, 'td')[1].find_element(By.CSS_SELECTOR, 'a').text.strip() == name:
            row.find_element(By.CSS_SELECTOR, REMOVE_BUTTON).click()
            WebDriverWait(driver, TIMEOUT).until(EC.staleness_of(row))
            visible(driver, '#content')
            return
    require(False, f'Cannot remove missing cart product {name!r}', actual)


def remove_scenario(driver, initial_ids, removals, expected):
    """TC06: retained products must keep their price, identity and quantity."""
    actual = {'product_quotes': [], 'transitions': []}
    with fixture('F6 precondition before removal', actual):
        for product_id in initial_ids:
            actual['product_quotes'].append(add_product(driver, product_id, 1))
        open_route(driver, 'checkout/cart')
        actual['before'] = cart_snapshot(driver)
        assert_cart(actual['before'], {PRODUCTS[p]: 1 for p in initial_ids}, actual)
    remaining = {PRODUCTS[p]: 1 for p in initial_ids}
    for name in removals:
        remove_product(driver, name, actual)
        remaining.pop(name)
        snapshot = cart_snapshot(driver)
        actual['transitions'].append({'removed': name, 'remaining': snapshot})
        assert_cart(snapshot, remaining, actual, baseline=actual['before'])
    require(remaining == expected, 'Removal scenario metadata is inconsistent', actual)
    driver.refresh()
    visible(driver, '#content')
    actual['after_refresh'] = cart_snapshot(driver)
    assert_cart(actual['after_refresh'], expected, actual, baseline=actual['before'])
    return actual


CASES = [
    Case('TC04-S1', 'F4', 'B', 'Add one iPhone', 'Product 40; quantity 1',
         'One iPhone row with quantity 1; line total equals unit price; page/cart price and monetary summary agree.',
         ['Verify a fresh empty cart.', 'Open iPhone and add quantity 1.',
          'Open cart and check product, quantity and line total.'],
         partial(add_scenario, additions=[('40', 1)], expected={'iPhone': 1})),
    Case('TC04-S2', 'F4', 'B', 'Add two iMac units', 'Product 41; quantity 2',
         'One iMac row with quantity 2; line total equals twice its unit price; page/cart price and monetary summary agree.',
         ['Verify a fresh empty cart.', 'Open iMac, enter 2 and add to cart.',
          'Check the cart row and line total.'],
         partial(add_scenario, additions=[('41', 2)], expected={'iMac': 2})),
    Case('TC04-S3', 'F4', 'B', 'Add the same product twice', 'Product 40; add 1, then 1',
         'A single iPhone row with quantity 2, with no duplicate row; page/cart price, line total and monetary summary agree.',
         ['Verify a fresh empty cart.', 'Add one iPhone, reopen its page and add one more.',
          'Check that the cart merges both additions into one row.'],
         partial(add_scenario, additions=[('40', 1), ('40', 1)], expected={'iPhone': 2})),
    Case('TC05-S1', 'F5', 'B', 'Increase cart quantity', 'iPhone quantity 1 -> 3',
         'Quantity becomes 3; line total equals three unit prices; unit price is unchanged; monetary summary agrees; refresh retains 3.',
         ['Add one iPhone and open cart.', 'Change quantity to 3 and click Update.',
          'Check quantity and line total, refresh and check persistence.'],
         partial(update_scenario, initial=1, updated=3)),
    Case('TC05-S2', 'F5', 'B', 'Decrease cart quantity', 'iPhone quantity 3 -> 1',
         'Quantity becomes 1; line total equals unit price; unit price is unchanged; monetary summary agrees; refresh retains 1.',
         ['Add three iPhone units and open cart.', 'Change quantity to 1 and click Update.',
          'Check quantity and line total, refresh and check persistence.'],
         partial(update_scenario, initial=3, updated=1)),
    Case('TC05-S3', 'F5', 'B', 'Set cart quantity to zero', 'iPhone quantity 1 -> 0',
         'The item is removed and an empty-cart message appears; refresh remains empty.',
         ['Add one iPhone and open cart.', 'Change quantity to 0 and click Update.',
          'Check zero product rows and the empty-cart message, then refresh.'],
         partial(update_scenario, initial=1, updated=0)),
    Case('TC06-S1', 'F6', 'B', 'Remove the only product', 'Cart: iPhone x1; remove iPhone',
         'No product rows, an empty-cart message, and the same empty state after refresh.',
         ['Add one iPhone and open cart.', 'Click Remove in the iPhone row.',
          'Check empty state and refresh to confirm it persists.'],
         partial(remove_scenario, initial_ids=['40'], removals=['iPhone'], expected={})),
    Case('TC06-S2', 'F6', 'B', 'Remove one of two products', 'Cart: iPhone x1 + iMac x1; remove iPhone',
         'iPhone is absent; iMac remains at quantity 1 with unchanged identity/model/unit price and correct line and summary totals after refresh.',
         ['Add one iPhone and one iMac, then open cart.', 'Remove only iPhone.',
          'Check the remaining iMac row and refresh to confirm persistence.'],
         partial(remove_scenario, initial_ids=['40','41'], removals=['iPhone'], expected={'iMac': 1})),
    Case('TC06-S3', 'F6', 'B', 'Remove the remaining final product', 'Cart: iPhone x1 + iMac x1; remove iPhone, then iMac',
         'The first removal retains iMac with unchanged identity/model/unit price and correct totals; the second empties the cart, including after refresh.',
         ['Add one iPhone and one iMac, then open cart.', 'Remove iPhone and verify iMac remains.',
          'Remove iMac, verify empty state and refresh.'],
         partial(remove_scenario, initial_ids=['40','41'], removals=['iPhone','iMac'], expected={})),
]

