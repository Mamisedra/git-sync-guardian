#!/bin/bash
set -e

# Git Sync Guardian — Automated installer
# Clones, builds, and registers the MCP server in Claude Code

REPO_URL="https://github.com/Mamisedra/git-sync-guardian.git"
DEFAULT_DIR="$HOME/.git-sync-guardian"
CLAUDE_CONFIG="$HOME/.claude.json"

echo "=== Git Sync Guardian — Installer ==="
echo ""

# 1. Determine install directory
INSTALL_DIR="${1:-$DEFAULT_DIR}"
echo "Install directory: $INSTALL_DIR"

# 2. Clone or update
if [ -d "$INSTALL_DIR" ]; then
  echo "Directory exists, pulling latest..."
  cd "$INSTALL_DIR" && git pull
else
  echo "Cloning repository..."
  git clone "$REPO_URL" "$INSTALL_DIR"
  cd "$INSTALL_DIR"
fi

# 3. Install dependencies & build
echo "Installing dependencies..."
npm install --silent

echo "Building..."
npm run build

# 4. Register in Claude Code config
DIST_INDEX="$INSTALL_DIR/dist/index.js"

if [ ! -f "$CLAUDE_CONFIG" ]; then
  echo "Creating $CLAUDE_CONFIG..."
  echo '{}' > "$CLAUDE_CONFIG"
fi

# Check if already registered
if grep -q "git-sync-guardian" "$CLAUDE_CONFIG" 2>/dev/null; then
  echo "MCP server already registered in $CLAUDE_CONFIG"
  echo "Updating path..."
  # Use node for safe JSON manipulation
  node -e "
    const fs = require('fs');
    const config = JSON.parse(fs.readFileSync('$CLAUDE_CONFIG', 'utf-8'));
    config.mcpServers = config.mcpServers || {};
    config.mcpServers['git-sync-guardian'] = {
      command: 'node',
      args: ['$DIST_INDEX']
    };
    fs.writeFileSync('$CLAUDE_CONFIG', JSON.stringify(config, null, 2) + '\n');
  "
else
  echo "Registering MCP server..."
  node -e "
    const fs = require('fs');
    const config = JSON.parse(fs.readFileSync('$CLAUDE_CONFIG', 'utf-8'));
    config.mcpServers = config.mcpServers || {};
    config.mcpServers['git-sync-guardian'] = {
      command: 'node',
      args: ['$DIST_INDEX']
    };
    fs.writeFileSync('$CLAUDE_CONFIG', JSON.stringify(config, null, 2) + '\n');
  "
fi

echo ""
echo "=== Installation complete! ==="
echo ""
echo "Restart Claude Code to load the server."
echo "Then try: \"Use init-sync on /path/to/my-repo\""
