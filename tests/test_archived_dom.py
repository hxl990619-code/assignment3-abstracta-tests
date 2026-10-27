"""Check Abstracta locator contracts against CUA-captured HTML with HTMLParser.

This tiny query implementation supports only the CSS features used below. It
checks saved DOM structure, not CSS visibility, browser behavior or live results.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
import unittest
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from member_a import (CARDS, PRODUCT_ID_FIELD, MISSING_PRODUCT_MESSAGES,
                      PRODUCT_LINK, PAGINATION)
from common import (PRODUCT_ADD, PRODUCT_HEADING, PRODUCT_METADATA,
                    PRODUCT_PRICE, PRODUCT_QUANTITY, current_price, money)
from member_b import CART_TOTAL_ROWS, UPDATE_BUTTON, REMOVE_BUTTON

SOURCE_ROOT = Path(__file__).resolve().parents[1]
# Full package: source/tests beside ../evidence; individual source archive:
# tests beside ./evidence. Prefer the archive-local evidence when both exist.
BASELINE_CANDIDATES = (SOURCE_ROOT / 'evidence' / 'new_run',
                       SOURCE_ROOT.parent / 'evidence' / 'new_run')
BASELINE = next((path for path in BASELINE_CANDIDATES if path.is_dir()),
                BASELINE_CANDIDATES[0])
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
        'meta', 'param', 'source', 'track', 'wbr'}


class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.parent = tag, dict(attrs or []), parent
        self.children = []
        self.text_parts = []

    @property
    def text(self):
        return ''.join(self.text_parts + [child.text for child in self.children])

    def descendants(self):
        for child in self.children:
            yield child
            yield from child.descendants()


class SavedDOM(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.root = Node('#document')
        self.stack = [self.root]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                self.stack = self.stack[:index]
                break

    def handle_data(self, data):
        self.stack[-1].text_parts.append(data)


def matches(node, simple):
    tag = re.match(r'^[\w-]+', simple)
    if tag and node.tag != tag.group():
        return False
    for token in re.findall(r'\[[^\]]*\]|[#.][\w-]+', simple):
        if token.startswith('#') and node.attrs.get('id') != token[1:]:
            return False
        if token.startswith('.') and token[1:] not in node.attrs.get('class', '').split():
            return False
        if token.startswith('['):
            match = re.fullmatch(r'''\[([\w-]+)(\^?=)["']([^"']*)["']\]''', token)
            if not match:
                raise ValueError(f'Unsupported test selector token: {token}')
            name, operator, value = match.groups()
            actual = node.attrs.get(name, '')
            if (operator == '=' and actual != value) or (operator == '^=' and not actual.startswith(value)):
                return False
    return True


def select(root, css):
    current, direct = [root], False
    for token in css.split():
        if token == '>':
            direct = True
            continue
        found = []
        for base in current:
            candidates = base.children if direct else base.descendants()
            for node in candidates:
                if matches(node, token) and node not in found:
                    found.append(node)
        current, direct = found, False
    return current


def saved(case_id):
    return SavedDOM((BASELINE / f'{case_id}.html').read_text(encoding='utf-8')).root


class CapturedDOMContracts(unittest.TestCase):
    """DOM compatibility only; website defects do not become offline failures."""
    def need(self, *ids):
        missing = [case_id for case_id in ids if not (BASELINE / f'{case_id}.html').is_file()]
        if missing:
            self.skipTest('CUA-captured Abstracta HTML unavailable: ' + ', '.join(missing))

    def test_home_cards_expose_current_price_independently_of_ex_tax(self):
        self.need('home')
        cards = select(saved('home'), '#content .product-thumb')
        self.assertTrue(cards)
        for card in cards:
            links = select(card, PRODUCT_LINK)
            self.assertEqual(len(links), 1)
            self.assertTrue(parse_qs(urlparse(links[0].attrs['href']).query).get('product_id'))
            price = select(card, '.price .price-new') or select(card, '.price')
            self.assertTrue(price)
            self.assertGreater(current_price(price[0].text), 0)

    def test_search_cards_and_pagination_use_captured_counts(self):
        cases = ['TC01-S1', 'TC01-S2', 'TC03-S1', 'TC03-S2', 'TC03-S3']
        self.need(*cases)
        for case_id in cases:
            with self.subTest(case_id=case_id):
                root = saved(case_id)
                cards = select(root, CARDS)
                self.assertTrue(cards)
                pages = select(root, PAGINATION)
                matches = [re.search(r'Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)', page.text)
                           for page in pages]
                bounds = next((match for match in matches if match), None)
                self.assertIsNotNone(bounds)
                self.assertEqual(len(cards), int(bounds.group(2)) - int(bounds.group(1)) + 1)
                for card in cards:
                    self.assertEqual(len(select(card, PRODUCT_LINK)), 1)
                    price = select(card, '.price .price-new') or select(card, '.price')
                    self.assertEqual(len(price), 1)
                    self.assertGreater(current_price(price[0].text), 0)
                self.assertEqual(len(select(root, '#product-search #input-sort')), 1)

    def test_no_match_capture_has_main_message_without_relabeling_it_as_correct(self):
        self.need('TC01-S3')
        root = saved('TC01-S3')
        self.assertEqual(select(root, CARDS), [])
        main = select(root, '#content')
        self.assertEqual(len(main), 1)
        self.assertTrue(main[0].text.strip())
        # Intentionally no assertion that the live website's message is correct.
        # The retained CUA run decides PASS/FAIL from its stated website oracle.

    def test_product_form_identity_button_and_information_fields(self):
        self.need('TC02-S1', 'TC02-S2')
        for case_id, product_id in [('TC02-S1', '40'), ('TC02-S2', '41')]:
            with self.subTest(case_id=case_id):
                root = saved(case_id)
                fields = select(root, PRODUCT_ID_FIELD)
                self.assertEqual(len(fields), 1)
                # CUA redacts all hidden input values. Their absence in saved
                # HTML cannot prove an empty field, correct ID or site defect.
                self.assertEqual(fields[0].attrs.get('name'), 'product_id')
                self.assertEqual(len(select(root, PRODUCT_ADD)), 1)
                self.assertEqual(len(select(root, PRODUCT_QUANTITY)), 1)
                headings = select(root, PRODUCT_HEADING)
                self.assertEqual(len(headings), 1)
                price = select(root, PRODUCT_PRICE)
                self.assertEqual(len(price), 1)
                self.assertGreater(current_price(price[0].text), 0)
                metadata = [node.text.strip() for node in select(root, PRODUCT_METADATA)]
                self.assertTrue(any(text.startswith('Product Code:') for text in metadata))
                self.assertTrue(any(text.startswith('Availability:') for text in metadata))

    def test_invalid_product_message_locator_excludes_heading_and_breadcrumb(self):
        self.need('TC02-S3')
        root = saved('TC02-S3')
        messages = select(root, MISSING_PRODUCT_MESSAGES)
        self.assertTrue(messages)
        self.assertTrue(all(node.tag == 'p' for node in messages))
        self.assertTrue(any(node.text.strip() for node in messages))
        # An observed incorrect heading/message is a website result, not an
        # excuse to make the Selenium oracle accept the wrong state.

    def test_cart_row_columns_summary_and_empty_state(self):
        self.need('TC04-S1', 'TC04-S2', 'TC04-S3', 'TC05-S3', 'TC06-S2')
        for case_id in ['TC04-S1', 'TC04-S2', 'TC04-S3', 'TC06-S2']:
            with self.subTest(case_id=case_id):
                root = saved(case_id)
                quantities = [n for n in root.descendants() if n.tag == 'input'
                              and n.attrs.get('name', '').startswith('quantity[')]
                self.assertTrue(quantities)
                for quantity in quantities:
                    row = quantity.parent
                    while row is not None and row.tag != 'tr':
                        row = row.parent
                    self.assertIsNotNone(row)
                    cells = [child for child in row.children if child.tag == 'td']
                    self.assertEqual(len(cells), 6)
                    links = select(cells[1], 'a')
                    self.assertEqual(len(links), 1)
                    self.assertTrue(parse_qs(urlparse(links[0].attrs['href']).query).get('product_id'))
                    self.assertTrue(cells[2].text.strip())
                    update = select(row, UPDATE_BUTTON)
                    remove = select(row, REMOVE_BUTTON)
                    self.assertEqual(len(update), 1)
                    self.assertEqual(len(remove), 1)
                    self.assertEqual(update[0].attrs.get('data-original-title') or update[0].attrs.get('title'), 'Update')
                    self.assertEqual(remove[0].attrs.get('data-original-title') or remove[0].attrs.get('title'), 'Remove')
                    money(cells[4].text)
                    money(cells[5].text)
                rows = select(root, CART_TOTAL_ROWS)
                self.assertGreaterEqual(len(rows), 2)
                labels = []
                for row in rows:
                    cells = [child for child in row.children if child.tag == 'td']
                    self.assertEqual(len(cells), 2)
                    labels.append(cells[0].text.strip().rstrip(':'))
                    money(cells[1].text)
                self.assertEqual(labels.count('Sub-Total'), 1)
                self.assertEqual(labels.count('Total'), 1)
        self.assertEqual(select(saved('TC05-S3'), CART_TOTAL_ROWS), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
