IMMERSIVE THEATRE - LOCAL PACKAGE
=================================

Open the application
--------------------
1. Keep this package in its original Stage_Atlas folder structure.
2. Double-click START.bat.
3. The launcher starts the server in the background and opens:
   http://127.0.0.1:8502

Stop the application
--------------------
Double-click STOP.bat. It stops only the verified Streamlit process started
from this package.

Runtime logs
------------
exports\runtime\streamlit-stdout.log
exports\runtime\streamlit-stderr.log

Package scope
-------------
The compact ZIP contains the application code, interface assets, configuration,
and launchers. It intentionally does not duplicate the local .venv, model
weights, source datasets, saved projects, Blender files, or exports. Extract it
over or beside the original Stage_Atlas installation and retain those folders.

The interface is English. The server binds only to 127.0.0.1:8502.
