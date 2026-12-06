"""Streamlit integration checks for selection, cached cutout approval and exports."""
import json
from pathlib import Path
from streamlit.testing.v1 import AppTest
from core import BASE

report = json.loads((BASE/'cutouts/verification.json').read_text())
at = AppTest.from_file(str(BASE/'app.py'), default_timeout=90)
at.session_state['selected'] = {'dataset_1_00008'}
at.run()
assert not at.exception, list(at.exception)
at.multiselect(key='subjects_dataset_1_00008').set_value([0]).run()
next(b for b in at.button if b.label=='Generate cutouts').click().run()
assert not at.exception, list(at.exception)
assert at.session_state['cutout_dataset_1_00008']['path']==report['cutout']
at.checkbox(key='use_cutout_dataset_1_00008').check().run()
assert not at.exception, list(at.exception)
assert at.session_state['use_cutout_dataset_1_00008']
# Changing subjects invalidates the accepted result; regeneration requires approval.
at.multiselect(key='subjects_dataset_1_00008').set_value([]).run()
assert not at.exception, list(at.exception)
assert not any(c.key=='use_cutout_dataset_1_00008' for c in at.checkbox)
at.checkbox(key='manual_dataset_1_00008').check().run()
next(b for b in at.button if b.label=='Generate cutouts').click().run()
assert not at.exception, list(at.exception)
assert any('failed' in m for m in at.session_state['cutout_messages'])
assert len(at.get('download_button'))==2
next(b for b in at.button if b.label=='Clear selection').click().run()
assert not at.exception, list(at.exception)
assert not at.session_state['selected']
print('PASS: selection, preview, explicit approval, changed prompts, invalid manual box, JSON/CSV exports, clear selection')
