import os
import sys
from email.message import Message

sys.path.insert(0, os.path.dirname(__file__))
import serve  # noqa: E402


def make_handler(root):
    handler = serve.CleanUrlHandler.__new__(serve.CleanUrlHandler)
    handler.directory = str(root)
    handler.headers = Message()
    return handler


def site(tmp_path):
    (tmp_path / 'clasa-9.html').write_text('grade', encoding='utf-8')
    (tmp_path / 'index.html').write_text('home', encoding='utf-8')
    (tmp_path / 'en').mkdir()
    (tmp_path / 'en' / 'index.html').write_text('en home', encoding='utf-8')
    (tmp_path / 'materiale' / 'pdf').mkdir(parents=True)
    (tmp_path / 'materiale' / 'x-1001.html').write_text('m', encoding='utf-8')
    (tmp_path / 'materiale' / 'pdf' / 'x-1001.pdf').write_bytes(b'%PDF')
    return make_handler(tmp_path)


def test_clean_url_serves_the_html_file(tmp_path):
    h = site(tmp_path)
    assert h.translate_path('/clasa-9') == str(tmp_path / 'clasa-9.html')
    assert h.translate_path('/clasa-9?tip=fise#t') == str(tmp_path / 'clasa-9.html')
    assert h.translate_path('/materiale/x-1001') == str(tmp_path / 'materiale' / 'x-1001.html')


def test_existing_files_and_folders_are_unchanged(tmp_path):
    h = site(tmp_path)
    assert h.translate_path('/clasa-9.html') == str(tmp_path / 'clasa-9.html')
    assert h.translate_path('/materiale/pdf/x-1001.pdf') == str(tmp_path / 'materiale' / 'pdf' / 'x-1001.pdf')
    assert os.path.normpath(h.translate_path('/en/')) == str(tmp_path / 'en')
    assert h.translate_path('/missing') == str(tmp_path / 'missing')
