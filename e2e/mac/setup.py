"""
Runs the whole setup on a real Mac, with the real Docker and xpra: opens Office
Assistant from Applications, as a person does, and answers its page.

Only for a throwaway Mac, as it installs into Applications. See e2e/README.md.

Usage: python3 e2e/mac/setup.py <disk image> <configuration's private key> <folder for pictures>

Follows site/configuration.json, signed with the key given.
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

APP = '/Applications/Office Assistant.app'
DOCKER = '/Applications/Docker.app/Contents/Resources/bin/docker'
HOME = os.path.expanduser('~')
RUNNING = HOME + '/.officeassistant/running'
# GitHub's Macs have taken over 20 minutes to get the images
LIMIT = 45 * 60

failures = []


def check(what, passed):
    print(('  passed: ' if passed else '  FAILED: ') + what, flush=True)
    if not passed:
        failures.append(what)


def run(*command):
    return subprocess.run(command, capture_output=True, text=True)


def picture(name):
    run('screencapture', '-x', f'{pictures}/{name}.png')


def windows():
    """Each window open, as its app, name, layer, whether shown, and place."""
    return run('swift', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'windows.swift')).stdout.splitlines()


def get(address):
    with urllib.request.urlopen(address, timeout=10) as answered:
        return json.load(answered)


def answer(address, question, given):
    body = json.dumps({'id': question['id'], 'answer': given}).encode()
    urllib.request.urlopen(urllib.request.Request(address + 'answer', body, method='POST'), timeout=10)


if not os.environ.get('GITHUB_ACTIONS'):
    sys.exit('Only for a throwaway Mac, as it installs into Applications')
image, key, pictures = (os.path.abspath(path) for path in sys.argv[1:4])
os.makedirs(pictures, exist_ok=True)

# Signed as its release is. The Mac's own openssl can not sign with this key
configuration = os.path.join(tempfile.mkdtemp(), 'configuration.json')
shutil.copy(os.path.join(os.path.dirname(__file__), '../../site/configuration.json'), configuration)
openssl = run('brew', '--prefix', 'openssl@3').stdout.strip() + '/bin/openssl'
subprocess.run([openssl, 'pkeyutl', '-sign', '-rawin', '-inkey', key, '-in', configuration,
                '-out', configuration + '.bin'], check=True)
with open(configuration + '.bin', 'rb') as signature, open(configuration + '.sig', 'wb') as encoded:
    encoded.write(base64.b64encode(signature.read()))

check('Docker is not there before', not os.path.exists('/Applications/Docker.app'))
subprocess.run(['hdiutil', 'attach', image, '-nobrowse'], check=True, stdout=subprocess.DEVNULL)
subprocess.run(['ditto', '/Volumes/Office Assistant/Office Assistant.app', APP], check=True)
subprocess.run(['hdiutil', 'detach', '/Volumes/Office Assistant'], check=True, stdout=subprocess.DEVNULL)
subprocess.run(['open', APP, '--args', '--config', configuration], check=True)

began = time.time()
address = None
said = []
asked = []
last = None
state = {}
while time.time() - began < LIMIT:
    time.sleep(1)
    if address is None:
        if os.path.exists(RUNNING) and os.path.getsize(RUNNING):
            address = open(RUNNING).read().strip()
            print('The page is at its address', flush=True)
        continue
    try:
        state = get(address + 'state')
    except OSError:
        break  # The program ended
    elapsed = int(time.time() - began)
    if state['activity'] != last:
        last = state['activity']
        print(f'{elapsed}s {last}', flush=True)
        picture(f'{elapsed:04d}')
    question = state.get('question')
    if question:
        asked.append(question.get('title') or question.get('text'))
        print(f'{elapsed}s ASKED {asked[-1]}', flush=True)
        # The first AI offered, and yes to all else
        answer(address, question, 0 if question['kind'] == 'choose' else True)
    if state.get('failed') or state.get('open'):
        break

picture('end')
print('\n'.join(state.get('lines', [])))
if state.get('failed'):
    print(state['failed']['message'])
check('the setup finished', bool(state.get('ready')))
running = run(DOCKER, 'ps', '--format', '{{.Names}}').stdout.split()
check(f'both containers run, being {running}', {'officeassistant', 'officeassistant-ai'} <= set(running))
page = run('curl', '-sS', '-o', '/dev/null', '-w', '%{http_code}', 'http://localhost:7878/').stdout
check(f'its page answers, with {page}', page == '200')
check('the xpra client runs', bool(run('pgrep', '-if', 'xpra').stdout))

# The application's window, and nothing of Docker's own asking the person anything
opened = []
for _ in range(12):
    time.sleep(10)
    opened = windows()
    if any(window.lower().startswith('xpra') and '| shown 1' in window for window in opened):
        break
picture('after')
print('\n'.join(opened))
check("the application's window is shown",
      any(window.lower().startswith('xpra') and '| shown 1' in window for window in opened))
check('Docker shows no window', not any(window.startswith('Docker') and '| shown 1' in window for window in opened))
if failures:
    sys.exit('Failed: ' + ', '.join(failures))
