#MISE description="Run the unit tests (node --test src/ web/ server/)"
#MISE depends=["install"]
npm test
exit $LASTEXITCODE
