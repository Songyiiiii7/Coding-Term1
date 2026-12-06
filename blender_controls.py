"""Stage Atlas client for the official Blender MCP stdio server."""
import asyncio
import json
import math
from datetime import timedelta
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

SERVER = Path(r'D:\Software\JN\week4\tools\blender_mcp\mcp')
SCRIPT = Path(__file__).with_name('blender_collage.py')


def build_code(items, layout='Row', height=2.5, spacing=0.45, depth=0.12):
    if layout not in ('Row', 'Grid', 'Arc'):
        raise ValueError('Unknown layout')
    if not all(math.isfinite(v) for v in (height, spacing, depth)) or height <= 0 or min(spacing, depth) < 0:
        raise ValueError('Height must be positive; spacing and depth must be nonnegative.')
    if not items:
        raise ValueError('Select at least one image first.')
    paths = list(dict.fromkeys(str(Path(i['path']).resolve(strict=True)) for i in items))
    sources = {str(Path(i['path']).resolve(strict=True)): str(Path(i.get('source_path', i['path'])).resolve()) for i in items}
    for path in paths:
        if not Path(path).is_file():
            raise ValueError('Not an image file: ' + path)
    payload = dict(paths=paths, sources=sources, layout=layout, height=height, spacing=spacing, depth=depth)
    return 'import json\nconfig = json.loads(' + repr(json.dumps(payload)) + ')\n' + SCRIPT.read_text(encoding='utf-8')


def decode_reply(reply):
    if reply.isError:
        raise RuntimeError(' '.join(c.text for c in reply.content if c.type == 'text'))
    data = reply.structuredContent
    if data is None:
        data = json.loads(next(c.text for c in reply.content if c.type == 'text'))
    if data.get('status') != 'ok':
        raise RuntimeError(data.get('message', str(data)))
    return data['result']


async def _send(code, progress):
    python = SERVER / '.venv' / 'Scripts' / 'python.exe'
    if not python.is_file() or not (SERVER / 'blmcp').is_dir():
        raise RuntimeError('Official Blender MCP server or its Python environment is missing: ' + str(SERVER))
    progress('Connecting to the official Blender MCP server...')
    params = StdioServerParameters(command=str(python), args=['-m', 'blmcp', '--transport', 'stdio'], cwd=str(SERVER))
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write, read_timeout_seconds=timedelta(seconds=330)) as session:
            await session.initialize()
            tools = await session.list_tools()
            if 'execute_blender_code' not in {t.name for t in tools.tools}:
                raise RuntimeError('Server does not expose execute_blender_code.')
            scene = decode_reply(await session.call_tool('execute_blender_code', {'code': "import bpy\nresult={'scene':bpy.context.scene.name}"}))
            progress('Connected to Blender scene: ' + scene['scene'] + '. Updating managed geometry...')
            return decode_reply(await session.call_tool('execute_blender_code', {'code': code}))


def send_to_blender(items, layout='Row', height=2.5, spacing=0.45, depth=0.12, progress=lambda message: None):
    code = build_code(items, layout, height, spacing, depth)
    return asyncio.run(_send(code, progress))


def render_controls(items):
    import streamlit as st
    st.caption('Send the current selection to Stage_Atlas_Collage. Keep Blender open with its MCP add-on server started. Values use Blender units.')
    cols = st.columns(4)
    layout = cols[0].selectbox('Layout', ['Row', 'Grid', 'Arc'])
    height = cols[1].number_input('Image height', min_value=0.1, max_value=100.0, value=2.5, step=0.1)
    spacing = cols[2].number_input('Spacing', min_value=0.0, max_value=100.0, value=0.45, step=0.05)
    depth = cols[3].number_input('Depth variation', min_value=0.0, max_value=100.0, value=0.12, step=0.05)
    st.caption('Connection is checked when you click Send / Update in Blender.')
    if not items:
        st.caption('Select at least one image to enable sending.')
    if st.button('Send / Update in Blender', disabled=not items, type='primary'):
        with st.status('Preparing selected images...', expanded=True) as status:
            try:
                result = send_to_blender(items, layout, height, spacing, depth, progress=st.write)
                status.update(label='Blender update complete', state='complete')
                st.success(f"Updated {result['count']} images in {result['collection']} ({result['created']} created, {result['reused']} reused).")
                for warning in result.get('warnings', []):
                    st.warning(warning)
            except Exception as exc:
                status.update(label='Blender update failed', state='error')
                def details(error):
                    children = getattr(error, 'exceptions', None)
                    return '; '.join(details(e) for e in children) if children else str(error)
                st.error(details(exc))
                st.info('Check that Blender is open and its MCP add-on server is started, then retry. A timeout may mean the update completed; retrying reuses collage objects.')
